# my-dinner — 오늘의 저녁 메뉴 추천

GitHub Actions의 **Run workflow** 버튼을 누르면 Cloudflare Workers AI가 오늘의 저녁 메뉴 한 가지와 음식 사진 한 장을 생성하고, GitHub Issue로 올립니다. 별도 서버, 데이터베이스, 유료 이미지 저장소 없이 실행합니다.

## 기술 구성

- **Node.js 26 Active LTS**, 내장 `fetch`, GitHub REST API (외부 npm 패키지 없음)
- **GitHub Actions**: `workflow_dispatch` 수동 실행, `actions/checkout@v6`, `actions/setup-node@v6`
- **AI 메뉴 추천**: `@cf/google/gemma-4-26b-a4b-it`
- **음식 이미지**: `@cf/black-forest-labs/flux-1-schnell`
- **이미지 저장**: 공개 GitHub 저장소의 `images/YYYY-MM-DD/<실행ID>-<시도번호>.jpg` (일부 응답은 `.png`)
- **결과**: `[오늘의 저녁] YYYY-MM-DD - 메뉴 이름` 형식의 GitHub Issue (한국시간 기준)

2026년 12월 확인된 모델 카탈로그에서 기존 Llama 후보가 목록에 없어서, Cloudflare가 무료 플랜 모델로 안내하는 Gemma 4를 선택했습니다.
모델 이름은 `src/prompt.mjs` 상수로 분리했습니다. AI 모델 및 무료 지원 여부는 Cloudflare 서비스 정책에 따라 변경될 수 있습니다.

## 사전 준비: GitHub Repository Secrets

이 저장소의 **Settings → Secrets and variables → Actions → Repository secrets**에서 아래 두 값을 **직접** 등록합니다.

| 이름 | 입력 값 |
|---|---|
| `CF_ACCOUNT_ID` | Cloudflare 계정의 32자리 Account ID |
| `CF_API_KEY` | **Cloudflare API Token** (변수 이름은 `API_KEY`지만 글로벌 API Key가 아닌 API Token을 사용) |

Cloudflare 대시보드에서 Workers AI를 사용할 계정을 선택하고 Account ID를 확인합니다. Cloudflare의 **My Profile → API Tokens → Create Token**에서 Workers AI 실행 권한이 있는, 대상 계정으로 범위를 제한한 토큰을 발급합니다. 일반적인 권한은 **Account → Workers AI → Read** 입니다. 정확한 토큰 권한 명칭과 범위는 발급 시 Cloudflare 화면 및 공식 문서에서 확인해 주세요. 토큰 자체는 README 또는 커밋에 기록하지 마세요.

별도 GitHub Personal Access Token은 필요하지 않습니다. GitHub Actions가 `GITHUB_TOKEN`을 자동으로 제공합니다. **Actions에서 기본 제공하는 토큰에 `contents: write`, `issues: write` 권한**을 워크플로에 지정했습니다. 저장소에서 Issues 기능이 켜져 있어야 합니다.

## 실행 방법

1. https://github.com/jichan4/my-dinner/actions 접속
2. 왼쪽에서 **Today's Dinner Recommendation** 선택
3. 오른쪽의 **Run workflow → Run workflow** 클릭
4. 실행이 끝나면 https://github.com/jichan4/my-dinner/issues 에서 새 Issue 확인
5. 문제가 발생하면 해당 Actions 실행의 **Generate dinner recommendation and GitHub Issue** 단계 로그 확인

워크플로 파일: `.github/workflows/my-dinner.yml`

자동 예약 실행(`schedule`)은 설정하지 않았습니다. 같은 날짜에 여러 번 실행해도 매번 새 이슈를 등록하며, 이미지 이름에는 Actions 실행 ID를 넣어 덮어쓰지 않습니다.

## 동작 순서

1. 최근 GitHub Issue의 제목에서 **최근 추천 메뉴 7개**를 읽습니다. (열린 이슈와 닫힌 이슈 모두 포함)
2. AI에 최근 메뉴를 제외하고 한 가지 메뉴를 **JSON**으로 추천해 달라고 요청합니다.
3. JSON 형식, 메뉴 중복 여부와 필수 6개 필드를 검사합니다. 잘못된 응답은 최대 2회 재요청합니다.
4. AI가 작성한 영어 이미지 프롬프트로 음식 이미지를 생성합니다. 반환된 Base64 파일의 형식과 크기를 검사합니다.
5. GitHub Contents API로 **저장소에 이미지 파일을 커밋**합니다. Issue 안에는 해당 **커밋 SHA를 고정한 raw 이미지 URL**을 넣습니다. 공개 저장소이므로 이미지도 공개됩니다.
6. GitHub Issues API로 메뉴 설명과 이미지가 포함된 이슈를 생성하고 URL을 로그에 출력합니다.

> 이미지 생성이나 이미지 커밋에 실패하면 **메뉴 정보만 있는 Issue**를 생성하고 본문 및 로그에 이미지 실패를 명확히 표시합니다. 메뉴 생성 자체가 실패하면 Issue를 만들지 않습니다. 이슈 생성이 실패하면 이미지 커밋만 남을 수 있습니다.

### 예시 결과

```markdown
# 오늘의 저녁 메뉴

## 추천 메뉴
**김치찌개**

### 음식 이미지
![김치찌개 음식 이미지](https://raw.githubusercontent.com/.../images/2026-12-22/1234-1.jpg)

### 음식 종류
한식 / 찌개

### 추천 이유
...

### 음식 특징 및 주요 재료
...

### 오늘의 한 줄 추천
...
```

## 무료 사용과 모델 제약

Cloudflare Workers AI의 Workers Free 플랜에는 **하루 10,000 Neurons** 무료 할당량이 있습니다. 한도는 **UTC 00:00**에 초기화됩니다. 이미지 1장과 텍스트 생성 1회의 소모량은 모델, 입력 및 옵션에 따라 달라지며, 재시도도 사용량에 포함될 수 있습니다. 요청이 계속 실패하거나 무료 할당량을 넘으면 Cloudflare 대시보드의 **Workers AI 사용량**을 먼저 확인하세요. **유료 요금제로 자동 업그레이드하지 않습니다.**

모델은 공식 가격표에 기재되어 있지만 계정별 정책, 지역·용량 제한, 모델 종료 정책에 따라 실제 호출 가능 여부는 달라질 수 있습니다. 이 프로젝트는 실제 Cloudflare 계정 토큰 없이 API를 실행하지 않았으므로 **실제 모델 접근 성공 여부는 초기 1회 수동 실행으로 확인해야 합니다.**

참고 공식 문서:
- https://developers.cloudflare.com/workers-ai/platform/pricing/
- https://developers.cloudflare.com/workers-ai/models/gemma-4-26b-a4b-it/
- https://developers.cloudflare.com/workers-ai/models/flux-1-schnell/
- https://developers.cloudflare.com/workers-ai/get-started/rest-api/
- https://developers.cloudflare.com/changelog/post/2026-11-05-planned-model-deprecations/
- https://docs.github.com/en/rest/repos/contents
- https://docs.github.com/en/rest/issues/issues

## 오류 해결

| 현상 | 확인할 것 |
|---|---|
| `CF_ACCOUNT_ID` 누락/형식 오류 | GitHub Actions Repository Secret 존재 여부, 32자리 Account ID |
| HTTP 401/403 | API Token 값과 대상 계정, Workers AI 실행 권한 및 모델의 무료 플랜 사용 가능 여부 |
| HTTP 404/410 | 모델 ID 변경 또는 모델 지원 종료 여부 |
| HTTP 429 또는 사용량 오류 | Cloudflare Workers AI 사용량 및 호출 제한 확인. 자동 반복 요청하지 않음 |
| AI JSON 파싱 오류 | 일시적인 모델 응답 오류. 최대 3회 생성 시도 후 종료 |
| 이미지 생성/저장 실패 | 이슈는 메뉴만 등록됨. GitHub 토큰 `contents: write` 권한과 모델 반환 형식 확인 |
| GitHub Issue 생성 실패 | 저장소 Issues 기능 활성화, `issues: write` 권한 및 Actions 정책 확인 |
| Issue 이미지 미표시 | 저장소 공개 여부, `images/` 파일 실제 생성 여부, 링크에 포함된 commit SHA 확인 |

## 로컬 테스트

Node.js 26 권장 (Mock 테스트는 Node.js 22에서도 검증됨). Cloudflare API Key가 없어도 네트워크 호출을 Mock으로 대체하는 테스트를 실행할 수 있습니다.

```bash
node --check src/index.mjs
node --test test/*.test.mjs
```

실제 Cloudflare API를 사용하는 테스트는 Secrets 등록 후 GitHub Actions에서 수동으로 실행해야 합니다.

## 파일 구성

```text
.github/workflows/my-dinner.yml  # 수동 실행, 권한과 테스트
src/index.mjs                    # 실행 흐름
src/cloudflare.mjs               # AI REST 요청, 재시도, 이미지 검증
src/github.mjs                   # 최근 메뉴, 이미지 커밋, Issue 생성
src/prompt.mjs                   # 모델 설정, 프롬프트, JSON/Markdown
 test/my-dinner.test.mjs          # Mock 기반 테스트
 images/YYYY-MM-DD/              # 워크플로 실행 후 생성되는 이미지
```
