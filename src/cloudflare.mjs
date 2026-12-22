import { IMAGE_MODEL, TEXT_MODEL, buildMenuPrompt, parseMenuResponse } from './prompt.mjs';

const TIMEOUT_MS = 60000;
const TRANSIENT = new Set([408, 500, 502, 503, 504]);

export class ApiError extends Error {
  constructor(service, status, code) {
    super(`${service} API 요청 실패 (HTTP ${status}${code ? `, 오류 코드 ${code}` : ''})`);
    this.name = 'ApiError';
    this.status = status;
  }
}

function errorCode(value) {
  const code = value?.errors?.[0]?.code ?? value?.error?.code;
  return typeof code === 'number' || (typeof code === 'string' && /^\d{1,8}$/.test(code)) ? String(code) : null;
}

export async function callCloudflare(model, input, { accountId, apiKey, fetcher = fetch, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetcher(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) {
        let json;
        try { json = await response.json(); } catch { /* 응답 형식에 무관하게 상태 코드로 판단 */ }
        const err = new ApiError('Cloudflare', response.status, errorCode(json));
        if (attempt < 2 && TRANSIENT.has(response.status)) {
          await sleep(750 * 2 ** attempt);
          continue;
        }
        throw err;
      }
      const output = await response.json();
      if (output?.success === false) throw new Error(`Cloudflare API 응답이 실패로 표시되었습니다${errorCode(output) ? ` (코드 ${errorCode(output)})` : ''}.`);
      if (!output || !('result' in output)) throw new Error('Cloudflare API 응답에 result가 없습니다.');
      return output.result;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (attempt < 2 && (error.name === 'TimeoutError' || error.name === 'AbortError' || error instanceof TypeError)) {
        await sleep(750 * 2 ** attempt);
        continue;
      }
      // 외부 서비스에서 던진 오류 메시지에 민감한 요청 정보가 포함되지 않도록 예외를 정규화
      if (error.name === 'TimeoutError' || error.name === 'AbortError') throw new Error('Cloudflare API 요청 시간이 초과되었습니다.');
      if (error instanceof TypeError) throw new Error('Cloudflare API 네트워크 요청에 실패했습니다.');
      throw error;
    }
  }
  throw new Error('Cloudflare API 요청을 완료하지 못했습니다.');
}

export async function generateMenu({ date, recentNames, accountId, apiKey, fetcher, sleep }) {
  let lastError;
  for (let i = 0; i < 3; i++) {
    const prompt = buildMenuPrompt(date, recentNames);
    const response = await callCloudflare(TEXT_MODEL, {
      messages: [
        { role: 'system', content: '당신은 한국어 저녁 메뉴 추천 도우미입니다. 반드시 JSON 객체 하나만 출력하세요.' },
        { role: 'user', content: prompt },
      ],
      max_completion_tokens: 1100,
      temperature: 0.75,
    }, { accountId, apiKey, fetcher, sleep });
    try {
      return parseMenuResponse(typeof response === 'string' ? response : (response?.response ?? response?.choices?.[0]?.message?.content), recentNames);
    } catch (error) {
      lastError = error;
      if (i < 2) console.warn(`AI 응답 형식 또는 메뉴 중복 확인 실패 (${i + 1}/3). 재요청합니다.`);
    }
  }
  throw new Error(`AI 메뉴 검증 실패 (3회): ${lastError?.message}`);
}

export function decodeImage(result) {
  const encoded = typeof result === 'string' ? result : result?.image;
  if (typeof encoded !== 'string') throw new Error('AI 이미지 응답에 Base64 image 데이터가 없습니다.');
  const raw = encoded.replace(/^data:image\/(?:jpeg|png);base64,/i, '').trim();
  if (!raw || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw) || raw.length % 4 === 1) {
    throw new Error('AI 이미지 Base64 형식이 올바르지 않습니다.');
  }
  const bytes = Buffer.from(raw, 'base64');
  if (bytes.length < 64 || bytes.length > 10 * 1024 * 1024) throw new Error('AI 이미지 파일 크기가 비정상적입니다.');
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && bytes.at(-2) === 0xff && bytes.at(-1) === 0xd9;
  const png = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && bytes.subarray(-8, -4).toString('ascii') === 'IEND';
  if (!jpeg && !png) throw new Error('AI 이미지가 지원하는 JPEG 또는 PNG 파일이 아닙니다.');
  return { bytes, extension: jpeg ? 'jpg' : 'png' };
}

export async function generateImage({ menu, accountId, apiKey, fetcher, sleep }) {
  const result = await callCloudflare(IMAGE_MODEL, { prompt: menu.imagePrompt.slice(0, 1800) }, { accountId, apiKey, fetcher, sleep });
  return decodeImage(result);
}
