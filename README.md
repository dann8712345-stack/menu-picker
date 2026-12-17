# 아무거나

> "오늘 뭐 먹지?" 고민을 버튼 한 번으로 끝내는 메뉴 추천 웹앱 (PWA)

**라이브 데모:** https://dann8712345-stack.github.io/menu-picker/
휴대폰 브라우저(iPhone Safari에서 확인)로 열고 "홈 화면에 추가"하면 앱처럼 쓸 수 있습니다.

![아무거나 화면 모음](docs/screenshots/overview.png)

| | |
|---|---|
| 기간 | 개인 프로젝트 (부트캠프 수강 중 제작, 현재 일상에서 직접 사용) |
| 스택 | HTML · CSS · JavaScript (프레임워크 없음), Node.js `node --test`, GitHub Actions / Pages, (선택) Cloudflare Worker |
| 핵심 | 재료 싫어요/좋아요 필터, 식단 모드, 가중치 추천, 오프라인 PWA, 데이터 백업, 테스트 33개 |

## 해결하려는 문제
- 매번 같은 메뉴만 떠올리거나 고르는 데 시간이 너무 오래 걸린다 (결정 피로)
- 싫어하는 재료·식단(채식, 다이어트, 벌크업) 때문에 걸러야 할 메뉴가 많다
- 기본 메뉴에 없는, 내가 자주 먹는 메뉴도 넣고 싶다

## 기능
- 14개 카테고리 중 여러 개 골라서 뽑기
- 재료 체크리스트: **싫어요**는 해당 재료가 든 메뉴 제외, **좋아요**는 더 자주 추천. 체크를 풀면 메뉴가 다시 돌아옴
- 식단 모드: 채식(비건 / 락토오보 / 페스코), 다이어트, 벌크업
- 최근 먹은 메뉴 제외(안 함 / 1일 / 3일 / 7일), 먹은 기록 저장·삭제·되돌리기
- 내 메뉴 추가·삭제, 기본 메뉴 숨기기·되돌리기
- **주변 식당 보기**: 서버를 연결하면 앱 안에서 가까운 순 목록(거리·주소·전화)을 보여 줌. 서버가 없으면 네이버/카카오/구글 지도 검색 링크로 동작
- **데이터 백업**: 설정 → 데이터 백업에서 JSON 파일로 내보내기·가져오기 (기기 변경, 브라우저 데이터 삭제 대비)
- 홈 화면에 추가(PWA), 오프라인 실행, 다크 모드(시스템 설정을 따름)

## 폴더 구조
```
menu-picker/
├─ index.html / style.css       화면 뼈대, 디자인(흑백 미니멀)
├─ config.js                    배포 설정 (장소 검색 서버 주소). 비밀 키는 넣지 않음
├─ data.js                      메뉴·재료·카테고리 데이터
├─ logic.js                     추천·제외·가중치·입력 검사·백업 검사 (화면과 분리된 순수 함수)
├─ app.js                       화면 그리기, 클릭 처리, 저장, 서비스워커 등록
├─ sw.js, manifest.webmanifest  PWA (오프라인, 홈 화면 설치)
├─ icons/, fonts/               앱 아이콘, Pretendard 글꼴(한글 2350자 부분집합, OFL 라이선스 포함)
├─ server/places-core.js        장소 검색 핵심 로직 (입력 검사, 카카오 호출, 응답 정리)
├─ server/server.js             내 컴퓨터/서버에서 돌리는 Node 서버 (앱 + /api/places)
├─ worker/worker.mjs, wrangler.toml   Cloudflare Worker 버전 (정적 호스팅과 함께 쓰기 좋음)
├─ .github/workflows/pages.yml  GitHub Pages 자동 배포
└─ tests/                       자동 테스트 (node --test, 33개)
```

## 실행과 테스트
- 앱만 보기: `index.html`을 열거나 VS Code Live Server. (홈 화면 설치·오프라인·주변 식당은 동작하지 않음)
- 테스트: 프로젝트 폴더에서 `node --test` (Node.js 18 이상)

## 1) https로 올리기 (GitHub Pages) — 홈 화면 설치에 필요
홈 화면 설치와 오프라인 기능은 **https 주소**에서만 동작합니다.
1. GitHub에서 새 저장소(예: `menu-picker`)를 만든다.
2. 이 폴더에서 터미널(Git Bash 또는 VS Code 터미널)을 열고:
   ```
   git init -b main
   git add .
   git commit -m "first commit"
   git remote add origin https://github.com/내아이디/menu-picker.git
   git push -u origin main
   ```
3. 저장소 **Settings → Pages → Source** 를 **GitHub Actions** 로 바꾼다. (1회)
4. **Actions** 탭에서 배포가 끝나면 `https://내아이디.github.io/menu-picker/` 주소가 생긴다.
5. 아이폰 Safari로 열고 공유 버튼 → **홈 화면에 추가**.
- 이후에는 `git push` 만 하면 테스트 → 배포가 자동으로 돌아갑니다.
- 파일 목록을 바꿨다면 `sw.js` 의 `CACHE` 이름 숫자를 올려 주세요.

## 2) 주변 식당 검색 서버 (API 키 숨기기)
**왜 서버가 필요한가**: 카카오 REST API 키를 `app.js` 같은 브라우저 코드에 넣으면 누구나 개발자도구로 꺼내 쓸 수 있습니다(키 도용, 요금·차단 문제). 그래서 `브라우저 → 내 서버 → 카카오` 순서로 호출하고, 키는 서버 환경변수에만 둡니다.

### 카카오 키 발급
1. https://developers.kakao.com 에서 앱을 만든다.
2. 앱 설정에서 **카카오맵(로컬) 사용**을 켠다. (꺼져 있으면 호출이 거부됨)
3. **REST API 키**를 복사한다. 이 키는 채팅·git·`config.js` 에 절대 붙여 넣지 않는다.

### A. 내 컴퓨터에서 먼저 해보기
```
# macOS / Linux / Git Bash
KAKAO_REST_KEY=복사한키 node server/server.js
# Windows PowerShell
$env:KAKAO_REST_KEY="복사한키"; node server/server.js
```
`config.js` 의 `placesApi` 를 `'/'` 로 바꾸고 http://localhost:8080 을 열면 "주변 식당 보기"가 나타납니다. (위치 권한 허용 필요, localhost 는 https 없이 허용됨)

### B. 인터넷에 올리기 (Cloudflare Worker, 무료 플랜)
GitHub Pages는 정적 파일만 올릴 수 있어서, 검색 서버는 Worker로 따로 올립니다.
명령어가 부담되면 대시보드로도 가능합니다: Workers & Pages에서 Worker를 만들고, `worker/worker-bundle.js`(원본 두 파일을 합친 버전) 내용을 붙여 넣은 뒤, Settings → Variables and Secrets에 `KAKAO_REST_KEY`를 **Secret**으로 등록하면 됩니다. (이 프로젝트의 실제 배포는 이 방식)
1. `wrangler.toml` 의 `ALLOWED_ORIGIN` 을 내 Pages 주소(`https://내아이디.github.io`)로 바꾼다. (경로 없이 origin만)
2. `npx wrangler secret put KAKAO_REST_KEY` → 키 붙여 넣기 (Cloudflare에만 저장됨)
3. `npx wrangler deploy` → `https://menu-picker-places.내계정.workers.dev` 주소가 나온다.
4. `config.js` 의 `placesApi` 에 그 주소를 적고 다시 push.

서버 쪽 보호 장치: 입력 검증(검색어 길이·좌표 범위), 허용한 출처만 CORS 허용, 카카오 오류 내용 비공개, 5초 타임아웃, (Node 서버) IP당 분당 30회 제한, 공개 파일 허용 목록. Worker 는 Cloudflare 대시보드의 Rate limiting 규칙을 추가로 걸어 두면 좋습니다.

## 데이터 백업 사용법
설정 탭 맨 아래쪽 "데이터 백업" → **내보내기**: 파일로 저장 또는 복사. **가져오기**: 파일 선택(또는 붙여 넣기) → 내용 확인 → "덮어쓰기". 가져오는 내용은 항목별로 검사해서 깨진 값은 버리고, 다른 앱의 파일은 거부합니다.

## 기술적 의사결정

**1. 프레임워크 없이 순수 JavaScript로 만들었다**
- 이유: 상태가 단순하고(설정·기록·내 메뉴) 화면이 4개뿐이라서, 빌드 도구와 의존성이 오히려 짐이 된다고 판단했습니다. 또 "프레임워크가 해 주던 일"(상태 변경 → 다시 그리기, 이벤트 처리)을 직접 구현해 보려는 학습 목적도 있었습니다.
- 대가: 화면이 커지면 다시 그리기 코드가 복잡해집니다. 다음 단계로 로그인·DB를 붙일 때는 React 같은 도구로 옮길 계획입니다.

**2. 데이터 / 로직 / 화면을 나눴다**
- `data.js`(데이터), `logic.js`(추천·제외·검증 계산), `app.js`(그리기·클릭 처리)로 분리하고, 계산은 모두 화면과 무관한 순수 함수로 작성했습니다.
- 덕분에 브라우저 없이 `node --test`만으로 33개 테스트를 돌릴 수 있고, GitHub Actions에서 테스트가 통과해야 배포되게 했습니다.

**3. API 키를 브라우저에 두지 않고, 중간 서버를 두었다**
- 주변 식당 검색은 카카오 REST API를 쓰는데, 키를 `app.js`에 넣으면 개발자도구로 누구나 꺼내 쓸 수 있습니다.
- 그래서 `브라우저 → 내 서버(Node 또는 Cloudflare Worker) → 카카오` 구조로 만들고, 키는 서버 환경변수에만 보관합니다.
- 서버 보호 장치: 입력 검증, 허용한 출처만 CORS 허용, 카카오 오류 내용 숨김, 5초 타임아웃, (Node 서버) IP당 분당 30회 제한.
- 서버 주소가 비어 있으면 기능이 자동으로 꺼지고 지도 앱 링크로만 동작하도록 해서, 서버 없이도 앱이 완결되게 했습니다.

**4. 저장된 데이터를 믿지 않는다**
- 설정·내 메뉴·백업 파일은 사용자가 직접 바꿀 수 있고 브라우저가 깨뜨릴 수도 있어서, 읽을 때마다 `normalize*` / `parseBackup`으로 항목별 검사 후 깨진 값만 버립니다. 그래서 저장 데이터가 손상돼도 앱이 멈추지 않습니다.
- 화면은 `innerHTML` 없이 `createTextNode`로 만들어서, 사용자가 입력한 메뉴 이름이 코드로 실행되는 XSS를 구조적으로 막았습니다.

**5. 그 밖의 선택**
- **추천 방식**: 단순 랜덤 대신, 좋아하는 재료 · "다른 메뉴"를 누른 횟수 · 먹은 횟수를 가중치로 반영한 룰렛 방식
- **제외 이유 추적**: 메뉴가 왜 빠졌는지 계산해 두어서 화면에서 바로 해제 가능
- **서비스워커**: 네트워크 우선 + 캐시 대체. 위치가 담긴 `/api/` 요청은 캐시하지 않음
- **CI/CD**: push → 테스트 → 공개할 파일만 골라 GitHub Pages 배포 (`server/`, `tests/` 등은 공개하지 않음)

## 직접 써 보며 배운 점
- 기능을 먼저 만들고 디자인을 나중에 바꾸는 과정에서, 로직과 화면을 분리해 둔 덕분에 디자인을 두 번 갈아엎어도 추천 로직은 건드리지 않았습니다.
- 외부 서비스(카카오)를 쓰는 순간 "키를 어디에 둘 것인가"가 기능 구현보다 큰 설계 문제가 된다는 것을 알게 되었습니다.

## 한계와 다음 단계
- 재료·식단 분류는 대표 재료 기준의 참고용입니다. 육수·소스·알레르기 성분은 반영하지 않습니다.
- 여러 기기 자동 동기화는 없습니다. (백업 파일로 수동 이동 → 다음 단계: 로그인 + DB 저장)
- 영업 여부·메뉴는 지도 앱에서 다시 확인해야 합니다.

## 라이선스 · 출처
- 글꼴: Pretendard (SIL Open Font License 1.1) — `fonts/Pretendard-LICENSE.txt`
