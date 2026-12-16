/*
 * worker.mjs — Cloudflare Workers 용 장소 검색 프록시 (무료 플랜으로 충분).
 * 정적 사이트(GitHub Pages)는 키를 숨길 수 없으므로, 이 Worker가 카카오 호출을 대신합니다.
 *
 * 배포:  npx wrangler secret put KAKAO_REST_KEY   →   npx wrangler deploy
 * 설정:  wrangler.toml 의 ALLOWED_ORIGIN 에 내 GitHub Pages 주소(예: https://내아이디.github.io)를 적기
 */
import core from '../server/places-core.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/api/places') return new Response('Not found', { status: 404 });
    const out = await core.handlePlaces({ method: request.method, url: request.url, origin: request.headers.get('Origin') }, env, fetch);
    return new Response(out.body || null, { status: out.status, headers: out.headers });
  },
};
