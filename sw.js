/*
 * sw.js — 서비스워커. 한 번 열어 본 뒤에는 인터넷이 없어도 앱이 열리게 파일을 저장(캐시)해 둡니다.
 *
 * 전략: "네트워크 먼저, 실패하면 저장본" (network-first)
 *  - 인터넷이 되면 항상 최신 파일을 받고, 받은 파일을 저장해 둠 → 코드를 고치면 바로 반영됨
 *  - 인터넷이 안 되면 저장해 둔 파일로 열림
 * 파일 목록을 바꾸면 아래 CACHE 이름의 숫자를 올려 주세요. (옛 저장본이 자동으로 지워짐)
 */
const CACHE = 'menu-picker-v8';
const ASSETS = [
  './',
  'index.html',
  'style.css',
  'data.js',
  'logic.js',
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
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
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

  event.respondWith(
    fetch(req)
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
