/*
 * sw.js — 서비스워커. 한 번 열어 본 뒤에는 인터넷이 없어도 앱이 열리게 파일을 저장(캐시)해 둡니다.
 *
 * 전략: "네트워크 먼저, 실패하면 저장본" (network-first)
 *  - 인터넷이 되면 항상 최신 파일을 받고, 받은 파일을 저장해 둠 → 코드를 고치면 바로 반영됨
 *  - 인터넷이 안 되면 저장해 둔 파일로 열림
 *  - 받을 때는 브라우저 임시저장(HTTP 캐시, GitHub Pages는 10분)을 그대로 쓰지 않고 서버에 "바뀌었나요?" 하고 확인함(no-cache)
 *    → logic.js 는 새 버전인데 app.js 는 옛 버전처럼 파일 버전이 섞여서 앱이 깨지는 일을 막음
 * 파일 목록을 바꾸면 아래 CACHE 이름의 숫자를 올려 주세요. (옛 저장본이 자동으로 지워짐)
 */
const CACHE = 'menu-picker-v15';
const ASSETS = [
  './',
  'index.html',
  'style.css',
  'data.js',
  'logic.js',
  'sync.js',
  'app.js',
  'config.js',
  'manifest.webmanifest',
  'fonts/PretendardVariable-subset.woff2',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS.map((a) => new Request(a, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  // 우리 사이트의 GET 요청만 다룸 (지도 앱 링크 같은 다른 사이트는 건드리지 않음)
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;   // 주변 식당 검색 결과(내 위치가 담긴 요청)는 저장하지 않음

  // 같은 주소를 새 Request로 다시 만들어 no-cache 옵션을 붙임 (이동(navigate) 요청은 옵션을 직접 못 붙임)
  const fresh = new Request(req.url, { cache: 'no-cache' });
  event.respondWith(
    fetch(fresh)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))),
  );
});
