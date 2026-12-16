// 실행: 프로젝트 폴더에서  node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../server/places-core.js');

const params = (obj) => new URLSearchParams(obj);
const kakaoBody = {
  documents: [
    { place_name: '맛있는 피자집', category_name: '음식점 > 양식 > 피자', road_address_name: '서울 중구 세종대로 1', address_name: '서울 중구 1', phone: '02-123-4567', distance: '123.4', place_url: 'http://place.map.kakao.com/111' },
    { place_name: '수상한 링크', category_name: '음식점', phone: '<b>x</b>', distance: 'abc', place_url: 'javascript:alert(1)' },
    { place_name: '', category_name: '이름 없음' },
  ],
};
const okFetch = (calls) => async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 200, json: async () => kakaoBody }; };

test('검색 조건: 정상 값은 통과하고 범위를 보정한다', () => {
  const r = core.parseParams(params({ query: '  피자   맛집 ', x: '127.0', y: '37.5', radius: '99999', size: '0' }));
  assert.ok(r.ok);
  assert.deepEqual(r.params, { query: '피자 맛집', x: 127, y: 37.5, radius: 5000, size: 1 });
});

test('검색 조건: 잘못된 입력은 거부한다', () => {
  assert.equal(core.parseParams(params({ x: '127', y: '37' })).ok, false);                       // 검색어 없음
  assert.equal(core.parseParams(params({ query: 'a'.repeat(31), x: '127', y: '37' })).ok, false); // 너무 긺
  assert.equal(core.parseParams(params({ query: '피자', x: '127' })).ok, false);                  // y 없음
  assert.equal(core.parseParams(params({ query: '피자', x: '999', y: '37' })).ok, false);         // 범위 밖
  assert.equal(core.parseParams(params({ query: '피자', x: 'abc', y: '37' })).ok, false);
});

test('카카오 응답 정리: 필요한 필드만, 위험한 링크·전화번호는 비운다', () => {
  const list = core.normalizeKakao(kakaoBody);
  assert.equal(list.length, 2);
  assert.deepEqual(list[0], { name: '맛있는 피자집', category: '피자', address: '서울 중구 세종대로 1', phone: '02-123-4567', distance: 123, url: 'https://place.map.kakao.com/111' });
  assert.equal(list[1].url, '');
  assert.equal(list[1].phone, '');
  assert.equal(list[1].distance, null);
  assert.deepEqual(core.normalizeKakao(null), []);
});

test('요청 처리: 키가 없으면 503, 키는 응답에 절대 노출되지 않는다', async () => {
  const out = await core.handlePlaces({ method: 'GET', url: '/api/places?query=피자&x=127&y=37' }, {}, async () => { throw new Error('호출되면 안 됨'); });
  assert.equal(out.status, 503);
});

test('요청 처리: 정상 흐름 — 카카오로 키를 헤더에 담아 호출하고 결과만 돌려준다', async () => {
  const calls = [];
  const out = await core.handlePlaces(
    { method: 'GET', url: '/api/places?query=피자&x=127.03&y=37.5', origin: 'https://me.github.io' },
    { KAKAO_REST_KEY: 'SECRET-KEY', ALLOWED_ORIGIN: 'https://me.github.io' }, okFetch(calls));
  assert.equal(out.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.headers.Authorization, 'KakaoAK SECRET-KEY');
  assert.ok(calls[0].url.includes('sort=distance'));
  assert.ok(!out.body.includes('SECRET-KEY'));
  assert.equal(JSON.parse(out.body).places.length, 2);
  assert.equal(out.headers['Access-Control-Allow-Origin'], 'https://me.github.io');
});

test('요청 처리: 허용하지 않은 출처에는 CORS 헤더를 주지 않는다', async () => {
  const out = await core.handlePlaces(
    { method: 'GET', url: '/api/places?query=피자&x=127&y=37', origin: 'https://evil.example' },
    { KAKAO_REST_KEY: 'k', ALLOWED_ORIGIN: 'https://me.github.io' }, okFetch([]));
  assert.equal(out.headers['Access-Control-Allow-Origin'], undefined);
});

test('요청 처리: 잘못된 메서드 405, 잘못된 입력 400, 카카오 오류는 내용 숨기고 502', async () => {
  const env = { KAKAO_REST_KEY: 'k' };
  assert.equal((await core.handlePlaces({ method: 'POST', url: '/api/places' }, env, okFetch([]))).status, 405);
  assert.equal((await core.handlePlaces({ method: 'GET', url: '/api/places?query=' }, env, okFetch([]))).status, 400);
  const bad = await core.handlePlaces({ method: 'GET', url: '/api/places?query=피자&x=127&y=37' }, env,
    async () => ({ ok: false, status: 401, json: async () => ({ message: 'invalid key k' }) }));
  assert.equal(bad.status, 502);
  assert.ok(!bad.body.includes('invalid key'));
});

test('Worker: 같은 로직을 Request/Response 형태로 감싸서 동작한다', async () => {
  const worker = (await import('../worker/worker.mjs')).default;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => kakaoBody });
  try {
    const res = await worker.fetch(new Request('https://x.workers.dev/api/places?query=피자&x=127&y=37'), { KAKAO_REST_KEY: 'k' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).places.length, 2);
    assert.equal((await worker.fetch(new Request('https://x.workers.dev/other'), {})).status, 404);
  } finally { globalThis.fetch = realFetch; }
});
