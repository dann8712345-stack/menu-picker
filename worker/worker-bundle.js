/*
 * worker-bundle.js — Cloudflare 대시보드에 그대로 붙여 넣을 수 있게 한 파일로 합친 버전
 * (worker/worker.mjs + server/places-core.js). 내용은 같고, 코드를 고칠 땐 원본 파일을 고친 뒤 다시 합치세요.
 *
 * 필요한 설정 (코드에 적지 않음):
 *   - Secret   KAKAO_REST_KEY  : 카카오 REST API 키  (대시보드 Settings → Variables and Secrets 에서 "Secret"으로 등록)
 *   - Variable ALLOWED_ORIGIN  : (선택) 허용할 사이트 주소. 비워 두면 아래 기본값을 사용
 */
const DEFAULT_ALLOWED_ORIGIN = 'https://dann8712345-stack.github.io';

/*
 * places-core.js — "근처 식당 검색" 백엔드의 핵심 로직 (서버 종류와 상관없는 순수 함수 + 요청 처리 1개).
 *
 * 왜 서버가 필요한가?
 *   카카오 로컬 API의 REST API 키를 브라우저 코드(app.js)에 넣으면 누구나 개발자도구로 꺼내 쓸 수 있습니다.
 *   그래서 브라우저 → (이 서버) → 카카오 순서로 호출하고, 키는 서버의 환경변수에만 둡니다.
 *
 * 이 파일은 Node 서버(server/server.js)와 Cloudflare Worker(worker/worker.mjs)가 함께 씁니다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlacesCore = factory();
})(globalThis, function () {
  'use strict';

  const DEFAULT_API_BASE = 'https://dapi.kakao.com';
  const QUERY_MAX = 30;

  /** 브라우저가 보낸 검색 조건을 검사하고 정리. 잘못되면 { ok:false, error } */
  function parseParams(searchParams) {
    const query = String(searchParams.get('query') || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!query) return { ok: false, error: '검색어가 필요해요.' };
    if (query.length > QUERY_MAX) return { ok: false, error: `검색어는 ${QUERY_MAX}자 이하여야 해요.` };

    const num = (key) => {
      const v = searchParams.get(key);
      return v == null || v.trim() === '' ? NaN : Number(v);
    };
    const x = num('x'); // 경도
    const y = num('y'); // 위도
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < -180 || x > 180 || y < -90 || y > 90) {
      return { ok: false, error: '위치(x, y) 값이 올바르지 않아요.' };
    }
    const clampInt = (v, min, max, fallback) => (Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback);
    // 정렬: 'accuracy'(검색어와의 연관도순) 또는 'distance'(가까운 순). 허용 목록 밖의 값은 기본값(distance)으로 되돌림
    const sort = searchParams.get('sort') === 'accuracy' ? 'accuracy' : 'distance';
    return {
      ok: true,
      params: { query, x, y, radius: clampInt(num('radius'), 100, 5000, 1500), size: clampInt(num('size'), 1, 15, 10), sort },
    };
  }

  function buildKakaoUrl(p, base = DEFAULT_API_BASE) {
    const q = new URLSearchParams({
      query: p.query, x: String(p.x), y: String(p.y), radius: String(p.radius), size: String(p.size), sort: p.sort === 'accuracy' ? 'accuracy' : 'distance',
    });
    return `${base}/v2/local/search/keyword.json?${q}`;
  }

  /** 카카오 응답에서 화면에 필요한 것만 꺼냄. 링크는 카카오맵 주소(https)만 허용 */
  function normalizeKakao(json) {
    const docs = json && Array.isArray(json.documents) ? json.documents : [];
    const str = (v, max = 120) => (typeof v === 'string' ? v.slice(0, max) : '');
    return docs.slice(0, 15).map((d) => {
      let url = str(d.place_url, 200).replace(/^http:\/\//, 'https://');
      if (!/^https:\/\/place\.map\.kakao\.com\//.test(url)) url = '';
      const distance = Number(d.distance);
      return {
        name: str(d.place_name, 60),
        category: str(d.category_name).split(' > ').slice(-1)[0],
        address: str(d.road_address_name) || str(d.address_name),
        phone: /^[0-9\-+() ]{5,20}$/.test(str(d.phone, 20)) ? str(d.phone, 20) : '',
        distance: Number.isFinite(distance) ? Math.round(distance) : null,
        url,
      };
    }).filter((p) => p.name);
  }

  /** CORS: ALLOWED_ORIGIN(쉼표로 여러 개)에 있는 주소에서 온 요청에만 허용 헤더를 붙임 */
  function corsHeaders(origin, env) {
    const allowed = String((env && env.ALLOWED_ORIGIN) || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (origin && allowed.includes(origin)) return { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
    return { Vary: 'Origin' };
  }

  const json = (status, body, extra = {}) => ({
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
    body: JSON.stringify(body),
  });

  /**
   * GET /api/places 요청 1개를 처리.
   *   req:   { method, url(문자열 또는 URL), origin }
   *   env:   { KAKAO_REST_KEY, ALLOWED_ORIGIN?, KAKAO_API_BASE? }   ← 키는 여기(서버 환경변수)에서만 읽음
   *   fetchImpl: fetch 함수 (테스트에서 가짜로 바꿔 끼움)
   * 돌려주는 값: { status, headers, body(JSON 글자) }
   */
  async function handlePlaces(req, env, fetchImpl) {
    const cors = corsHeaders(req.origin, env);
    if (req.method === 'OPTIONS') return { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '600' }, body: '' };
    if (req.method !== 'GET') return json(405, { error: 'GET만 지원해요.' }, cors);

    const key = env && env.KAKAO_REST_KEY;
    if (!key) return json(503, { error: '서버에 검색 키가 설정되지 않았어요.' }, cors);

    const parsed = parseParams(new URL(String(req.url), 'http://local').searchParams);
    if (!parsed.ok) return json(400, { error: parsed.error }, cors);

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    try {
      const res = await fetchImpl(buildKakaoUrl(parsed.params, (env && env.KAKAO_API_BASE) || DEFAULT_API_BASE), {
        headers: { Authorization: `KakaoAK ${key}` },
        signal: ctrl.signal,
      });
      if (!res.ok) {
        // 카카오가 준 오류 내용(키 관련 정보가 있을 수 있음)은 그대로 전달하지 않음
        return json(res.status === 429 ? 429 : 502, { error: '장소 검색 서비스에 문제가 있어요. 잠시 후 다시 시도해 주세요.' }, cors);
      }
      return json(200, { places: normalizeKakao(await res.json()) }, cors);
    } catch (e) {
      return json(504, { error: '장소 검색 서비스 응답이 늦어요. 잠시 후 다시 시도해 주세요.' }, cors);
    } finally {
      clearTimeout(timer);
    }
  }

  return { parseParams, buildKakaoUrl, normalizeKakao, corsHeaders, handlePlaces };
});


const core = globalThis.PlacesCore;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/api/places') return new Response('Not found', { status: 404 });
    const e = { ...env, ALLOWED_ORIGIN: env.ALLOWED_ORIGIN || DEFAULT_ALLOWED_ORIGIN };
    const out = await core.handlePlaces({ method: request.method, url: request.url, origin: request.headers.get('Origin') }, e, fetch);
    return new Response(out.body || null, { status: out.status, headers: out.headers });
  },
};
