import { randomUUID } from 'node:crypto';
import { parseRecentIssueName } from './prompt.mjs';

const GITHUB_API_VERSION = '2026-03-10';
const RETRIABLE = new Set([502, 503, 504]);

export async function githubRequest(path, { token, method = 'GET', body, fetcher = fetch, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetcher(`https://api.github.com${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': GITHUB_API_VERSION,
          'Content-Type': 'application/json',
          'User-Agent': 'my-dinner-actions',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) {
        if (RETRIABLE.has(response.status) && attempt < 2) {
          await sleep(750 * 2 ** attempt);
          continue;
        }
        throw new Error(`GitHub API 요청 실패 (HTTP ${response.status}, ${method} ${path.split('?')[0]})`);
      }
      return await response.json();
    } catch (error) {
      if (attempt < 2 && (error.name === 'TimeoutError' || error.name === 'AbortError' || error instanceof TypeError)) {
        await sleep(750 * 2 ** attempt);
        continue;
      }
      if (error.name === 'TimeoutError' || error.name === 'AbortError') throw new Error('GitHub API 요청 시간이 초과되었습니다.');
      if (error instanceof TypeError) throw new Error('GitHub API 네트워크 요청에 실패했습니다.');
      throw error;
    }
  }
  throw new Error('GitHub API 요청을 완료하지 못했습니다.');
}

export async function recentMenus({ repository, token, fetcher, sleep, count = 7 }) {
  const recent = [];
  for (let page = 1; page <= 3 && recent.length < count; page++) {
    const issues = await githubRequest(`/repos/${repository}/issues?state=all&sort=created&direction=desc&per_page=100&page=${page}`, { token, fetcher, sleep });
    if (!Array.isArray(issues)) throw new Error('GitHub Issues 목록 응답이 올바르지 않습니다.');
    for (const issue of issues) {
      if (issue.pull_request) continue;
      const name = parseRecentIssueName(issue.title ?? '');
      if (name) recent.push(name);
      if (recent.length >= count) break;
    }
    if (issues.length < 100) break;
  }
  return recent;
}

export async function uploadImage({ repository, token, date, runId, attempt, image, fetcher, sleep }) {
  const id = /^\d+$/.test(runId ?? '') ? `${runId}-${/^\d+$/.test(attempt ?? '') ? attempt : '1'}` : randomUUID();
  const path = `images/${date}/${id}.${image.extension}`;
  const segments = path.split('/').map(encodeURIComponent).join('/');
  const result = await githubRequest(`/repos/${repository}/contents/${segments}`, {
    token, method: 'PUT', fetcher, sleep,
    body: { message: `chore(images): add dinner photo for ${date} (${id})`, content: image.bytes.toString('base64') },
  });
  const commitSha = result?.commit?.sha;
  if (!/^[0-9a-f]{40}$/.test(commitSha ?? '')) throw new Error('GitHub 이미지 커밋 SHA를 확인하지 못했습니다.');
  return { path, url: `https://raw.githubusercontent.com/${repository}/${commitSha}/${path}`, commitSha };
}

export async function createDinnerIssue({ repository, token, date, menu, body, fetcher, sleep }) {
  const title = `[오늘의 저녁] ${date} - ${menu.name.replace(/[\r\n]/g, ' ')}`;
  const result = await githubRequest(`/repos/${repository}/issues`, {
    token, method: 'POST', fetcher, sleep, body: { title, body },
  });
  if (typeof result?.html_url !== 'string' || !result?.number) throw new Error('GitHub 이슈 생성 응답을 검증하지 못했습니다.');
  return result.html_url;
}
