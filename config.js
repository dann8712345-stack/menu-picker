/*
 * config.js — 배포할 때 바꾸는 설정. (비밀 키는 여기에 절대 넣지 마세요! 이 파일은 누구나 볼 수 있어요.)
 *
 * placesApi: 장소 검색 서버 주소.
 *   ''                                   → 사용 안 함 (추천 카드에는 지도 앱 검색 링크만 나옴)
 *   '/'                                  → 이 사이트와 같은 서버에 /api/places 가 있을 때 (server/server.js)
 *   'https://xxx.workers.dev'            → Cloudflare Worker 주소 (worker/worker.mjs)
 */
window.MENU_CONFIG = {
  placesApi: 'https://menu-picker-place.dann8712345.workers.dev',
};
