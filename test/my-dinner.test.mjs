import test from 'node:test';
import assert from 'node:assert/strict';
import { todayKst, parseMenuResponse, buildIssueBody, parseRecentIssueName, normalizedName } from '../src/prompt.mjs';
import { decodeImage, generateMenu, generateImage, callCloudflare } from '../src/cloudflare.mjs';
import { recentMenus, uploadImage, createDinnerIssue } from '../src/github.mjs';
import { requiredEnvironment, run } from '../src/index.mjs';

const menu = {
  name: '김치찌개', category: '한식 / 찌개', reason: '따뜻하고 얼큰합니다.',
  ingredients: '김치, 돼지고기, 두부를 사용합니다.', tip: '밥과 함께 먹어요.',
  imagePrompt: 'Photorealistic Korean kimchi stew with pork and tofu, natural light, no text, no logo, no watermark',
};
const jpg = Buffer.from([255,216,255,...Array(60).fill(2),255,217]);
const jsonResponse = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const env = {
  CF_ACCOUNT_ID: 'a'.repeat(32), CF_API_KEY: 'test-key', GITHUB_TOKEN: 'test-github', GITHUB_REPOSITORY: 'jichan4/my-dinner',
  GITHUB_RUN_ID: '1234', GITHUB_RUN_ATTEMPT: '1',
};

test('KST 날짜는 UTC 날짜와 다를 수 있다', () => {
  assert.equal(todayKst(new Date('2026-12-21T16:00:00Z')), '2026-12-22');
});

test('AI 응답 검증 및 중복 제외', () => {
  assert.equal(parseMenuResponse('```json\n' + JSON.stringify(menu) + '\n```').name, '김치찌개');
  assert.equal(normalizedName(' 김치 찌개 '), normalizedName('김치찌개'));
  assert.throws(() => parseMenuResponse(JSON.stringify(menu), ['김치 찌개']), /최근 추천/);
  assert.throws(() => parseMenuResponse('{invalid json}'), /JSON/);
  assert.throws(() => parseMenuResponse(JSON.stringify({ name: '라면' })), /필드/);
});

test('이미지 파일 및 MIME 타입 검증', () => {
  assert.equal(decodeImage({ image: jpg.toString('base64') }).extension, 'jpg');
  assert.equal(decodeImage({ image: 'data:image/jpeg;base64,' + jpg.toString('base64') }).bytes.length, jpg.length);
  assert.throws(() => decodeImage({ image: Buffer.from('not an image').toString('base64') }), /크기|지원/);
  assert.throws(() => decodeImage({ image: 'invalid!' }), /Base64/);
});

test('최근 7회 이슈만 필터링 및 Markdown 본문 렌더링', async () => {
  const recent = await recentMenus({ repository: env.GITHUB_REPOSITORY, token: env.GITHUB_TOKEN, fetcher: async () => jsonResponse([
    { title: '잡담' }, { title: '[오늘의 저녁] 2026-12-21 - 불고기' },
    { title: '[오늘의 저녁] 2026-12-20 - 김밥', pull_request: {} },
    { title: '[오늘의 저녁] 2026-12-19 - 짜장면' },
  ]) });
  assert.deepEqual(recent, ['불고기', '짜장면']);
  assert.equal(parseRecentIssueName('[오늘의 저녁] 2026-12-22 - 비빔밥'), '비빔밥');
  const body = buildIssueBody({ date: '2026-12-22', menu, imageUrl: 'https://raw.githubusercontent.com/test/image.jpg' });
  assert.match(body, /!\[김치찌개 음식 이미지\]\(https:\/\/raw.githubusercontent.com\/test\/image.jpg\)/);
  assert.match(buildIssueBody({ date: '2026-12-22', menu, imageError: '이미지 오류' }), /이미지를 생성하거나 저장하지 못했습니다/);
});

test('GitHub 이미지 업로드에는 Base64와 고정 커밋 SHA를 사용한다', async () => {
  let sent;
  const uploaded = await uploadImage({ repository: env.GITHUB_REPOSITORY, token: env.GITHUB_TOKEN, date: '2026-12-22', runId: '1234', attempt: '1', image: { bytes: jpg, extension: 'jpg' }, fetcher: async (url, options) => {
    sent = { url, options };
    return jsonResponse({ commit: { sha: 'a'.repeat(40) } }, 201);
  } });
  assert.equal(JSON.parse(sent.options.body).content, jpg.toString('base64'));
  assert.match(uploaded.url, /raw.githubusercontent.com\/jichan4\/my-dinner\/a{40}\/images\/2026-12-22\/1234-1.jpg/);
  assert.equal((await createDinnerIssue({ repository: env.GITHUB_REPOSITORY, token: env.GITHUB_TOKEN, date: '2026-12-22', menu, body: 'test', fetcher: async () => jsonResponse({ number: 15, html_url: 'https://github.com/jichan4/my-dinner/issues/15' }, 201) })), 'https://github.com/jichan4/my-dinner/issues/15');
});

test('환경 변수 누락과 잘못된 계정 ID 확인', () => {
  assert.throws(() => requiredEnvironment({}), /CF_ACCOUNT_ID/);
  assert.throws(() => requiredEnvironment({ ...env, CF_ACCOUNT_ID: 'wrong' }), /32자리/);
  assert.equal(requiredEnvironment(env).repository, 'jichan4/my-dinner');
});

test('Cloudflare 503은 재시도하고 인증 실패는 재시도하지 않는다', async () => {
  let attempts = 0;
  const result = await callCloudflare('x', { prompt: 'hi' }, { accountId: env.CF_ACCOUNT_ID, apiKey: env.CF_API_KEY, fetcher: async () => {
    attempts++;
    return attempts === 1 ? jsonResponse({ errors: [{ code: 1001 }] }, 503) : jsonResponse({ success: true, result: { response: 'ok' } });
  }, sleep: async () => {} });
  assert.equal(attempts, 2);
  assert.equal(result.response, 'ok');
  await assert.rejects(callCloudflare('x', {}, { accountId: env.CF_ACCOUNT_ID, apiKey: env.CF_API_KEY, fetcher: async () => { attempts++; return jsonResponse({ errors: [{ code: 1000 }] }, 401); }, sleep: async () => {} }), /401/);
  assert.equal(attempts, 3);
});

test('잘못된 AI JSON 이후 재시도하여 올바른 추천을 받는다', async () => {
  let calls = 0;
  const item = await generateMenu({ date: '2026-12-22', recentNames: [], accountId: env.CF_ACCOUNT_ID, apiKey: env.CF_API_KEY, fetcher: async () => {
    calls++;
    return jsonResponse({ success: true, result: { response: calls === 1 ? 'invalid' : JSON.stringify(menu) } });
  }, sleep: async () => {} });
  assert.equal(item.name, '김치찌개');
  assert.equal(calls, 2);
});

test('실행 통합 Mock: AI → 이미지 업로드 → Issue 생성', async () => {
  const events = [];
  const fetcher = async (url, options) => {
    events.push(options.method);
    if (url.includes('/issues?')) return jsonResponse([{ title: '[오늘의 저녁] 2026-12-21 - 짜장면' }]);
    if (url.includes('/ai/run/') && url.includes('flux-1-schnell')) return jsonResponse({ success: true, result: { image: jpg.toString('base64') } });
    if (url.includes('/ai/run/')) return jsonResponse({ success: true, result: { response: JSON.stringify(menu) } });
    if (url.includes('/contents/')) return jsonResponse({ commit: { sha: 'b'.repeat(40) } }, 201);
    if (url.endsWith('/issues')) {
      const issue = JSON.parse(options.body);
      assert.match(issue.body, /raw.githubusercontent.com/);
      return jsonResponse({ number: 1, html_url: 'https://github.com/jichan4/my-dinner/issues/1' }, 201);
    }
    throw Error('Unexpected URL ' + url);
  };
  const result = await run(env, { fetcher, sleep: async () => {} });
  assert.equal(result.url, 'https://github.com/jichan4/my-dinner/issues/1');
  assert.deepEqual(events, ['GET', 'POST', 'POST', 'PUT', 'POST']);
});

test('이미지 실패 시 텍스트 Issue로 이어진다', async () => {
  let body;
  const fetcher = async (url, options) => {
    if (url.includes('/issues?')) return jsonResponse([]);
    if (url.includes('/ai/run/') && url.includes('flux-1-schnell')) return jsonResponse({ errors: [{ code: 9999 }] }, 403);
    if (url.includes('/ai/run/')) return jsonResponse({ success: true, result: { response: JSON.stringify(menu) } });
    if (url.endsWith('/issues')) { body = JSON.parse(options.body).body; return jsonResponse({ number: 2, html_url: 'https://github.com/jichan4/my-dinner/issues/2' }, 201); }
    throw Error('Unexpected URL');
  };
  const result = await run(env, { fetcher, sleep: async () => {} });
  assert.equal(result.imageUrl, null);
  assert.match(body, /이미지를 생성하거나 저장하지 못했습니다/);
});


test('Gemma 4 choices 응답 형식에서 메뉴를 추출한다', async () => {
  const generated = await generateMenu({ date: '2026-12-22', recentNames: [], accountId: env.CF_ACCOUNT_ID, apiKey: env.CF_API_KEY,
    fetcher: async () => jsonResponse({ success: true, result: { choices: [{ message: { content: JSON.stringify(menu) } }] } }),
    sleep: async () => {},
  });
  assert.equal(generated.name, '김치찌개');
});
