export const TEXT_MODEL = '@cf/meta/llama-3.1-8b-instruct-fp8-fast';
export const IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell';

export function todayKst(now = new Date()) {
  const pieces = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const date = Object.fromEntries(pieces.map(({ type, value }) => [type, value]));
  return `${date.year}-${date.month}-${date.day}`;
}

export function normalizedName(name) {
  return name.normalize('NFKC').toLocaleLowerCase('ko-KR').replace(/[\s\p{P}\p{S}]/gu, '');
}

export function buildMenuPrompt(date, recentNames = []) {
  const exclude = recentNames.length ? recentNames.map(name => `- ${name}`).join('\n') : '(없음)';
  return `오늘 날짜는 ${date} (한국시간)입니다. 한국에서 저녁으로 먹을 메뉴 하나만 추천하세요.
한식, 중식, 일식, 양식을 다양하게 고려하고, 집밥/배달/외식 중 어느 것이든 괜찮습니다.
실제로 존재하고 한국에서 구하기 쉬운 음식을 골라주세요. 특정 계절이나 특수 재료에만 의존하지 마세요.
다음 최근 추천 메뉴와 동일한 메뉴는 절대 선택하지 마세요:\n${exclude}
정확히 아래 6개 문자열 필드를 가진 JSON 객체 하나만 출력하세요. 코드펜스, 설명, 머리말은 쓰지 마세요.
{"name":"메뉴 이름","category":"음식 종류 (예: 한식 / 찌개)","reason":"추천 이유 1~2문장","ingredients":"음식 특징과 주요 재료 1~2문장","tip":"한 줄 추천","imagePrompt":"음식 사진 생성을 위한 구체적인 영어 프롬프트"}
imagePrompt는 실제 메뉴 이름과 재료가 일치하도록 영어로 작성하세요. 사진 같은 사실적인 음식 이미지, 자연광, 음식 중심 구도, no text, no logo, no watermark 조건을 포함하세요.
모든 필드에 실제 내용을 채우세요. imagePrompt를 제외한 나머지 필드는 자연스러운 한국어로 쓰세요.`;
}

export function parseMenuResponse(raw, recentNames = []) {
  if (typeof raw !== 'string' || raw.length > 15000) throw new Error('AI 응답이 비어 있거나 너무 깁니다.');
  const stripped = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let parsed;
  try { parsed = JSON.parse(stripped); }
  catch { throw new Error('AI가 유효한 JSON을 반환하지 않았습니다.'); }
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') {
    throw new Error('AI 응답은 JSON 객체여야 합니다.');
  }
  const fields = ['name', 'category', 'reason', 'ingredients', 'tip', 'imagePrompt'];
  const maxLengths = { name: 80, category: 100, reason: 600, ingredients: 600, tip: 250, imagePrompt: 1200 };
  const menu = {};
  for (const key of fields) {
    if (typeof parsed[key] !== 'string' || !parsed[key].trim() || parsed[key].trim().length > maxLengths[key]) {
      throw new Error(`AI 응답의 ${key} 필드가 유효하지 않습니다.`);
    }
    menu[key] = parsed[key].trim();
  }
  if (recentNames.map(normalizedName).includes(normalizedName(menu.name))) {
    throw new Error('AI가 최근 추천 메뉴를 다시 추천했습니다.');
  }
  return menu;
}

function markdownText(value) {
  return value.replace(/\\/g, '\\\\').replace(/([*_`\[\]<>])/g, '\\$1').replace(/\r?\n/g, ' ');
}

export function buildIssueBody({ date, menu, imageUrl = null, imageError = null }) {
  const lines = [
    '# 오늘의 저녁 메뉴',
    '',
    '## 추천 메뉴',
    `**${markdownText(menu.name)}**`,
    '',
    '### 음식 이미지',
    '',
  ];
  if (imageUrl) lines.push(`![${markdownText(menu.name)} 음식 이미지](${imageUrl})`);
  else lines.push(`이미지를 생성하거나 저장하지 못했습니다. (${imageError ? markdownText(imageError) : '알 수 없는 오류'})`);
  lines.push(
    '', '### 음식 종류', markdownText(menu.category),
    '', '### 추천 이유', markdownText(menu.reason),
    '', '### 음식 특징 및 주요 재료', markdownText(menu.ingredients),
    '', '### 오늘의 한 줄 추천', markdownText(menu.tip),
    '', '---', `*${date} (한국시간) · AI가 생성한 저녁 메뉴 추천입니다.*`, ''
  );
  return lines.join('\n');
}

export function parseRecentIssueName(title) {
  const match = /^\[오늘의 저녁\] \d{4}-\d{2}-\d{2} - (.+)$/.exec(title);
  return match?.[1]?.trim() || null;
}
