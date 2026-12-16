# 아무거나 (오늘 뭐 먹지)

"뭐 먹지?" 고민을 줄여 주는 메뉴 추천 웹앱입니다. 카테고리를 고르고 버튼 한 번으로 메뉴를 뽑고, 근처 식당 검색까지 이어집니다.
프레임워크 없이 HTML/CSS/JavaScript로 만들었고, 설정·기록·내 메뉴는 브라우저(localStorage)에 저장됩니다. 장소 검색만 작은 서버(키 보관용)를 씁니다.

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
1. `wrangler.toml` 의 `ALLOWED_ORIGIN` 을 내 Pages 주소(`https://내아이디.github.io`)로 바꾼다. (경로 없이 origin만)
2. `npx wrangler secret put KAKAO_REST_KEY` → 키 붙여 넣기 (Cloudflare에만 저장됨)
3. `npx wrangler deploy` → `https://menu-picker-places.내계정.workers.dev` 주소가 나온다.
4. `config.js` 의 `placesApi` 에 그 주소를 적고 다시 push.

서버 쪽 보호 장치: 입력 검증(검색어 길이·좌표 범위), 허용한 출처만 CORS 허용, 카카오 오류 내용 비공개, 5초 타임아웃, (Node 서버) IP당 분당 30회 제한, 공개 파일 허용 목록. Worker 는 Cloudflare 대시보드의 Rate limiting 규칙을 추가로 걸어 두면 좋습니다.

## 데이터 백업 사용법
설정 탭 맨 아래쪽 "데이터 백업" → **내보내기**: 파일로 저장 또는 복사. **가져오기**: 파일 선택(또는 붙여 넣기) → 내용 확인 → "덮어쓰기". 가져오는 내용은 항목별로 검사해서 깨진 값은 버리고, 다른 앱의 파일은 거부합니다.

## 기술적 포인트 (면접에서 설명할 만한 부분)
- **데이터 / 로직 / 화면 분리**: 계산을 `logic.js` 로 빼서 화면 없이 테스트 (33개 테스트)
- **가중치 추천**: 좋아하는 재료, "다른 메뉴" 횟수, 자주 먹은 메뉴를 반영한 룰렛 방식
- **제외 이유 추적**: 메뉴마다 왜 제외됐는지 계산해서 화면에서 바로 해제
- **입력 검증과 복구**: 내 메뉴·가져오기·저장값 모두 `normalize*` / `parseBackup` 으로 걸러서 깨진 데이터에도 앱이 죽지 않음
- **비밀 키 분리**: 프록시 서버 설계, 환경변수, CORS 허용 목록, 오류 정보 숨김
- **안전한 렌더링과 링크**: `innerHTML` 미사용, 외부 링크는 `rel="noopener noreferrer"` 및 카카오맵 주소만 허용
- **PWA**: 서비스워커(네트워크 우선), 위치가 담긴 `/api/` 요청은 캐시하지 않음
- **CI/CD**: GitHub Actions로 테스트 후 자동 배포

## 한계와 다음 단계
- 재료·식단 분류는 대표 재료 기준의 참고용입니다. 육수·소스·알레르기 성분은 반영하지 않습니다.
- 여러 기기 자동 동기화는 없습니다. (백업 파일로 수동 이동 → 다음 단계: 로그인 + DB 저장)
- 영업 여부·메뉴는 지도 앱에서 다시 확인해야 합니다.

## 라이선스 · 출처
- 글꼴: Pretendard (SIL Open Font License 1.1) — `fonts/Pretendard-LICENSE.txt`
