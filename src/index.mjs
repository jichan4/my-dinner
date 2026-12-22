import { generateMenu, generateImage } from './cloudflare.mjs';
import { recentMenus, uploadImage, createDinnerIssue } from './github.mjs';
import { todayKst, buildIssueBody, TEXT_MODEL, IMAGE_MODEL } from './prompt.mjs';

export function requiredEnvironment(env) {
  const names = ['CF_ACCOUNT_ID', 'CF_API_KEY', 'GITHUB_TOKEN', 'GITHUB_REPOSITORY'];
  for (const name of names) if (typeof env[name] !== 'string' || !env[name].trim()) throw new Error(`필수 환경 변수가 없습니다: ${name}`);
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(env.GITHUB_REPOSITORY)) throw new Error('GITHUB_REPOSITORY 형식이 올바르지 않습니다.');
  if (!/^[a-f0-9]{32}$/.test(env.CF_ACCOUNT_ID)) throw new Error('CF_ACCOUNT_ID는 Cloudflare의 32자리 16진수 Account ID여야 합니다.');
  return {
    accountId: env.CF_ACCOUNT_ID,
    apiKey: env.CF_API_KEY,
    token: env.GITHUB_TOKEN,
    repository: env.GITHUB_REPOSITORY,
    runId: env.GITHUB_RUN_ID,
    attempt: env.GITHUB_RUN_ATTEMPT,
  };
}

export async function run(env = process.env, { fetcher, sleep } = {}) {
  const settings = requiredEnvironment(env);
  const date = todayKst();
  console.log(`[1/4] ${date} (KST) 최근 추천 메뉴 조회`);
  const recentNames = await recentMenus({ repository: settings.repository, token: settings.token, fetcher, sleep });
  console.log(`최근 추천 메뉴 ${recentNames.length}개를 제외합니다.`);
  console.log(`[2/4] AI 메뉴 추천 (${TEXT_MODEL})`);
  const menu = await generateMenu({ date, recentNames, accountId: settings.accountId, apiKey: settings.apiKey, fetcher, sleep });
  console.log(`추천 메뉴: ${menu.name}`);

  console.log(`[3/4] AI 이미지 생성 (${IMAGE_MODEL}) 및 저장`);
  let imageUrl = null;
  let imageError = null;
  try {
    const image = await generateImage({ menu, accountId: settings.accountId, apiKey: settings.apiKey, fetcher, sleep });
    const uploaded = await uploadImage({ repository: settings.repository, token: settings.token, date, runId: settings.runId, attempt: settings.attempt, image, fetcher, sleep });
    imageUrl = uploaded.url;
    console.log(`이미지 저장 완료: ${uploaded.path}`);
  } catch (error) {
    imageError = '이미지 생성 또는 GitHub 저장 실패';
    console.warn(`이미지 처리에 실패했습니다. 텍스트 이슈로 계속 진행합니다. 사유: ${error.message}`);
  }

  console.log('[4/4] GitHub Issue 생성');
  const body = buildIssueBody({ date, menu, imageUrl, imageError });
  const url = await createDinnerIssue({ repository: settings.repository, token: settings.token, date, menu, body, fetcher, sleep });
  console.log(`Issue URL: ${url}`);
  console.log(imageUrl ? '결과: 성공 (메뉴 + 이미지)' : '결과: 부분 성공 (메뉴만 등록됨, 이미지 실패)');
  return { url, imageUrl, menu };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  run().catch(error => { console.error(`실행 실패: ${error.message}`); process.exitCode = 1; });
}
