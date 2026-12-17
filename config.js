/*
 * config.js — 배포할 때 바꾸는 설정. (비밀 키는 여기에 절대 넣지 마세요! 이 파일은 누구나 볼 수 있어요.)
 *
 * placesApi: 장소 검색 서버 주소.
 *   ''                                   → 사용 안 함 (추천 카드에는 지도 앱 검색 링크만 나옴)
 *   '/'                                  → 이 사이트와 같은 서버에 /api/places 가 있을 때 (server/server.js)
 *   'https://xxx.workers.dev'            → Cloudflare Worker 주소 (worker/worker.mjs)
 *
 * supabase: 로그인 + 기기 간 동기화 (비워 두면 로그인 화면이 아예 나오지 않고, 앱은 이 기기 안에서만 동작)
 *   url: 'https://프로젝트ID.supabase.co'
 *   key: 공개용 키 (Publishable key 또는 anon key). 공개해도 되는 키이고, 내 데이터는 DB의 행 단위 보안(RLS)이 지켜 줍니다.
 *        ⚠ secret key / service_role 키는 절대 넣지 마세요. (넣으면 앱이 거부합니다)
 */
window.MENU_CONFIG = {
  placesApi: 'https://menu-picker-place.dann8712345.workers.dev',
  supabase: {
    url: 'https://zbfwpisjitbnlovvoklm.supabase.co',
    key: 'sb_publishable_zuzSCkcv70Nf9j-7xNNIUg_WcJUIIde',   // 공개용 키 (secret key 아님)
  },
};
