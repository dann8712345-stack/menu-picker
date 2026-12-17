// 실행: 프로젝트 폴더에서  node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../sync.js');
const L = require('../logic.js');

const URL_OK = 'https://abcdefghij.supabase.co';
const KEY_OK = 'sb_publishable_abcdefghijklmnopqrstuvwxyz';
const jwt = (payload) => `x.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.y`;

const emptyState = () => ({ settings: L.normalizeSettings({}), custom: [], hidden: [], skips: {}, history: [] });
const T0 = 1_000_000;

// ---------- 가짜 Supabase (메모리) ----------
function fakeSupabase({ confirmEmail = false } = {}) {
  const users = new Map();      // email → { id, password }
  const tokens = new Map();     // access_token → user id
  const refreshes = new Map();  // refresh_token → user id
  const rows = new Map();       // user id → { doc, rev }
  const log = [];
  let n = 0;
  const hooks = { beforeUpdate: null };
  const json = (status, data) => ({ ok: status >= 200 && status < 300, status, json: async () => data });
  const sessionFor = (id, email) => {
    const access = `at-${id}-${++n}`; const refresh = `rt-${id}-${n}`;
    tokens.set(access, id); refreshes.set(refresh, id);
    return { access_token: access, refresh_token: refresh, expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id, email } };
  };
  const fetch = async (url, opts = {}) => {
    const u = new URL(url);
    const method = opts.method || 'GET';
    const headers = opts.headers || {};
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    log.push({ method, path: u.pathname + u.search, headers, body });
    if (!headers.apikey) return json(401, { message: 'no apikey' });
    if (u.pathname === '/auth/v1/signup') {
      if (users.has(body.email)) return json(422, { error_code: 'user_already_exists', msg: 'User already registered' });
      if (body.password.length < 8) return json(422, { error_code: 'weak_password', msg: 'x' });
      const id = `00000000-0000-4000-8000-${String(users.size + 1).padStart(12, '0')}`;
      users.set(body.email, { id, password: body.password });
      return confirmEmail ? json(200, { id, email: body.email }) : json(200, sessionFor(id, body.email));
    }
    if (u.pathname === '/auth/v1/token' && u.searchParams.get('grant_type') === 'password') {
      const user = users.get(body.email);
      if (!user || user.password !== body.password) return json(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      return json(200, sessionFor(user.id, body.email));
    }
    if (u.pathname === '/auth/v1/token' && u.searchParams.get('grant_type') === 'refresh_token') {
      const id = refreshes.get(body.refresh_token);
      if (!id) return json(400, { error_code: 'refresh_token_not_found' });
      refreshes.delete(body.refresh_token);
      const email = [...users.entries()].find(([, v]) => v.id === id)[0];
      return json(200, sessionFor(id, email));
    }
    if (u.pathname === '/auth/v1/logout') return json(204, null);
    if (u.pathname === '/rest/v1/app_state') {
      const uid = tokens.get((headers.Authorization || '').replace('Bearer ', ''));
      if (!uid) return json(401, { message: 'JWT expired' });
      const filterUser = (u.searchParams.get('user_id') || '').replace('eq.', '');
      if (filterUser && filterUser !== uid) return json(200, method === 'GET' ? [] : []);   // RLS: 남의 행은 보이지도 바뀌지도 않음
      if (method === 'GET') return json(200, rows.has(uid) ? [{ doc: rows.get(uid).doc, rev: rows.get(uid).rev }] : []);
      if (method === 'POST') {
        if (body.user_id !== uid) return json(403, { message: 'RLS violation' });
        if (rows.has(uid)) return json(409, { code: '23505' });
        rows.set(uid, { doc: body.doc, rev: body.rev }); return json(201, [{ rev: body.rev }]);
      }
      if (method === 'PATCH') {
        if (hooks.beforeUpdate) { const h = hooks.beforeUpdate; hooks.beforeUpdate = null; h(uid); }
        const wantRev = Number((u.searchParams.get('rev') || '').replace('eq.', ''));
        const row = rows.get(uid);
        if (!row || row.rev !== wantRev) return json(200, []);
        rows.set(uid, { doc: body.doc, rev: body.rev }); return json(200, [{ rev: body.rev }]);
      }
      if (method === 'DELETE') { rows.delete(uid); return json(204, null); }
    }
    return json(404, {});
  };
  return { fetch, users, rows, tokens, log, hooks };
}

// 한 대의 '기기': 상태 + 변경 추적 + 동기화
function device(client, session) {
  const d = { state: emptyState(), meta: S.normalizeMeta(null), session };
  d.edit = (fn, now) => { fn(d.state); const r = S.trackChanges(d.meta, d.state, now); d.meta = r.meta; };
  d.doc = () => S.buildDoc(d.state, d.meta);
  d.sync = async () => S.syncOnce({
    client, session: d.session, getLocal: d.doc,
    applyMerged: (doc) => { const a = S.adoptDoc(doc); d.state = a.state; d.meta = a.meta; },
  });
  return d;
}

// ---------- 합치기 ----------
test('합치기: 항목별로 나중에 바꾼 쪽이 이기고, 시각이 같으면 서버(두 번째) 값이 이긴다', () => {
  const a = S.buildDoc({ ...emptyState(), settings: L.normalizeSettings({ dislikes: ['당근'] }) }, { at: { settings: 200, hidden: 50 } });
  const b = S.buildDoc({ ...emptyState(), settings: L.normalizeSettings({ dislikes: ['오이'] }), hidden: ['김치찌개'] }, { at: { settings: 100, hidden: 300 } });
  const m = S.mergeDocs(a, b);
  assert.deepEqual(m.settings.value.dislikes, ['당근'], '설정은 a가 더 나중');
  assert.deepEqual(m.hidden.value, ['김치찌개'], '숨긴 메뉴는 b가 더 나중');
  const t1 = S.buildDoc({ ...emptyState(), settings: L.normalizeSettings({ dislikes: ['당근'] }) }, { at: { settings: 5 } });
  const t2 = S.buildDoc({ ...emptyState(), settings: L.normalizeSettings({ dislikes: ['오이'] }) }, { at: { settings: 5 } });
  assert.deepEqual(S.mergeDocs(t1, t2).settings.value.dislikes, ['오이']);
});

test('합치기: 먹은 기록은 양쪽을 합치고, 지운 기록은 다시 살아나지 않는다', () => {
  const e = (name, at) => ({ name, at });
  const a = S.buildDoc({ ...emptyState(), history: [e('김치찌개', 1), e('피자', 2)] }, { deleted: [] });
  const b = S.buildDoc({ ...emptyState(), history: [e('피자', 2), e('라면', 3)] }, { deleted: ['김치찌개@1'] });
  const m = S.mergeDocs(a, b);
  assert.deepEqual(m.history.entries.map((x) => x.name), ['피자', '라면']);
  assert.deepEqual(m.history.deleted, ['김치찌개@1']);
});

test('합치기: 기록은 500개까지만 남기고, 같은 기록은 한 번만 센다', () => {
  const many = Array.from({ length: 600 }, (_, i) => ({ name: '라면', at: i + 1 }));
  const m = S.mergeDocs(S.buildDoc({ ...emptyState(), history: many }, null), S.buildDoc({ ...emptyState(), history: many }, null));
  assert.equal(m.history.entries.length, 500);
  assert.equal(m.history.entries.at(-1).at, 600);
});

test('문서 검사: 서버에서 온 값은 믿지 않는다', () => {
  assert.equal(S.normalizeDoc(null), null);
  assert.equal(S.normalizeDoc('x'), null);
  assert.equal(S.normalizeDoc({ v: 2 }), null);
  const evil = S.normalizeDoc({
    v: 1,
    settings: { value: { dislikes: ['<script>', '당근'], vegLevel: 'constructor', diet: 'hack' }, at: 'abc' },
    custom: { value: [{ name: '<img onerror=x>', category: 'korean' }, { name: '정상 메뉴', category: 'korean' }, 5, null], at: -5 },
    hidden: { value: ['없는메뉴', '김치찌개'], at: 7 },
    skips: { value: { 김치찌개: 99999, bad: -1, x: 'y' }, at: 1 },
    history: { entries: [{ name: '피자', at: 1 }, { name: 5, at: 2 }, { name: '라면', at: 'x' }, null], deleted: ['a@1', 5, 'a@1'] },
  });
  assert.deepEqual(evil.settings.value.dislikes, ['당근']);
  assert.equal(evil.settings.value.vegLevel, 'ovolacto');
  assert.equal(evil.settings.value.diet, 'none');
  assert.equal(evil.settings.at, 0);
  assert.deepEqual(evil.custom.value.map((m) => m.name), ['정상 메뉴']);
  assert.equal(evil.custom.at, 0);
  assert.deepEqual(evil.hidden.value, ['김치찌개']);
  assert.deepEqual(evil.skips.value, { 김치찌개: 1000 });
  assert.deepEqual(evil.history.entries, [{ name: '피자', at: 1 }]);
  assert.deepEqual(evil.history.deleted, ['a@1']);
});

// ---------- 변경 추적 ----------
test('변경 추적: 처음엔 기본값과 다른 항목만 시각을 찍는다 (이미 쓰던 데이터가 빈 서버 값에 지지 않게)', () => {
  const state = { ...emptyState(), settings: L.normalizeSettings({ dislikes: ['당근'] }), history: [{ name: '피자', at: 5 }] };
  const { meta, changed } = S.trackChanges(null, state, T0);
  assert.equal(meta.at.settings, T0);
  assert.equal(meta.at.custom, 0);
  assert.equal(meta.at.hidden, 0);
  assert.equal(changed, true);
  assert.equal(S.trackChanges(null, emptyState(), T0).changed, false);
});

test('변경 추적: 바뀐 항목만 시각이 오르고, 지운 기록은 tombstone이 된다', () => {
  let r = S.trackChanges(null, emptyState(), T0);
  const state = { ...emptyState(), history: [{ name: '피자', at: 5 }, { name: '라면', at: 6 }] };
  r = S.trackChanges(r.meta, state, T0 + 10);
  assert.equal(r.changed, true);
  assert.equal(r.meta.at.settings, 0, '설정은 안 바뀜');
  assert.deepEqual(r.meta.deleted, []);
  const after = { ...state, history: [{ name: '라면', at: 6 }], hidden: ['김치찌개'] };
  r = S.trackChanges(r.meta, after, T0 + 20);
  assert.deepEqual(r.meta.deleted, ['피자@5']);
  assert.equal(r.meta.at.hidden, T0 + 20);
  assert.equal(r.meta.at.settings, 0);
  assert.equal(S.trackChanges(r.meta, after, T0 + 30).changed, false, '그대로면 변경 없음');
});

test('변경 추적: 서버에서 받아 반영한 것은 내가 바꾼 것으로 치지 않는다', () => {
  const remote = S.buildDoc({ ...emptyState(), hidden: ['김치찌개'], history: [{ name: '피자', at: 1 }] }, { at: { hidden: 50 } });
  const adopted = S.adoptDoc(S.normalizeDoc(remote));
  assert.equal(adopted.meta.at.hidden, 50);
  const r = S.trackChanges(adopted.meta, adopted.state, T0);
  assert.equal(r.changed, false);
  assert.equal(r.meta.at.hidden, 50);
});

// ---------- 키 검사 ----------
test('공개 키만 허용: 비밀 키는 거부', () => {
  assert.equal(S.isPublicKey('sb_publishable_abcdefghijklmnopqrstuvwxyz'), true);
  assert.equal(S.isPublicKey('sb_secret_abcdefghijklmnopqrstuvwxyz'), false);
  assert.equal(S.isPublicKey(jwt({ role: 'anon' })), true);
  assert.equal(S.isPublicKey(jwt({ role: 'service_role' })), false);
  assert.equal(S.isPublicKey(jwt({})), false);
  for (const bad of ['', null, undefined, 123, 'short', 'a b c d e f g h i j k l m n o p', 'x.y.z']) assert.equal(S.isPublicKey(bad), false);
});

test('주소 검사: supabase.co 가 아니면 설정 안 된 것으로 보고 아무것도 보내지 않는다', async () => {
  const sent = [];
  const c = S.createClient({ url: 'https://evil.example.com', key: KEY_OK, fetch: async (...a) => { sent.push(a); return { ok: true, status: 200, json: async () => ({}) }; } });
  assert.equal(c.configured, false);
  await assert.rejects(() => c.signIn('a@b.co', 'password1'), (e) => e.kind === 'config');
  assert.equal(sent.length, 0);
  assert.equal(S.createClient({ url: 'http://abcdefghij.supabase.co', key: KEY_OK, fetch: async () => {} }).configured, false, 'https 만');
  assert.equal(S.createClient({ url: URL_OK, key: jwt({ role: 'service_role' }), fetch: async () => {} }).configured, false);
  assert.equal(S.createClient({ url: `${URL_OK}/`, key: KEY_OK, fetch: async () => {} }).configured, true, '끝의 / 는 허용');
});

// ---------- 로그인 ----------
test('로그인/가입: 성공, 실패 메시지, 이메일 인증 대기', async () => {
  const fb = fakeSupabase();
  const c = S.createClient({ url: URL_OK, key: KEY_OK, fetch: fb.fetch });
  const up = await c.signUp('me@example.com', 'password1');
  assert.ok(up.session.access_token && up.session.user.email === 'me@example.com');
  await assert.rejects(() => c.signUp('me@example.com', 'password1'), (e) => e.kind === 'auth' && /이미 가입/.test(e.message));
  await assert.rejects(() => c.signUp('x@example.com', '123'), (e) => /약해요/.test(e.message));
  const inn = await c.signIn('me@example.com', 'password1');
  assert.equal(inn.session.user.id, up.session.user.id);
  await assert.rejects(() => c.signIn('me@example.com', 'wrong-password'), (e) => e.kind === 'auth' && /맞지 않아요/.test(e.message) && !/Invalid/.test(e.message), '서버 영어 문구를 그대로 보여 주지 않는다');
  const fb2 = fakeSupabase({ confirmEmail: true });
  const c2 = S.createClient({ url: URL_OK, key: KEY_OK, fetch: fb2.fetch });
  assert.deepEqual(await c2.signUp('a@example.com', 'password1'), { needsConfirm: true });
});

test('로그인: 네트워크가 없으면 network 오류, 5xx 는 server 오류', async () => {
  const c = S.createClient({ url: URL_OK, key: KEY_OK, fetch: async () => { throw new TypeError('fetch failed'); } });
  await assert.rejects(() => c.signIn('a@b.co', 'password1'), (e) => e.kind === 'network');
  const c2 = S.createClient({ url: URL_OK, key: KEY_OK, fetch: async () => ({ ok: false, status: 503, json: async () => { throw new Error('html'); } }) });
  await assert.rejects(() => c2.signIn('a@b.co', 'password1'), (e) => e.kind === 'server');
});

test('세션: 만료가 가까우면 새로 받고, 아니면 그대로 쓴다', async () => {
  const fb = fakeSupabase();
  let t = 1_000_000_000_000;
  const c = S.createClient({ url: URL_OK, key: KEY_OK, fetch: fb.fetch, now: () => t });
  const { session } = await c.signUp('me@example.com', 'password1');
  const s1 = { ...session, expires_at: Math.floor(t / 1000) + 3600 };
  assert.equal(await c.fresh(s1), s1);
  const s2 = { ...session, expires_at: Math.floor(t / 1000) + 30 };
  const next = await c.fresh(s2);
  assert.notEqual(next.access_token, session.access_token);
  await assert.rejects(() => c.refresh(s2), (e) => e.kind === 'auth', '이미 쓴 새로고침 토큰은 거부');
});

// ---------- 동기화 ----------
async function twoDevices() {
  const fb = fakeSupabase();
  const client = S.createClient({ url: URL_OK, key: KEY_OK, fetch: fb.fetch });
  const { session } = await client.signUp('me@example.com', 'password1');
  const sB = (await client.signIn('me@example.com', 'password1')).session;
  return { fb, client, A: device(client, session), B: device(client, sB) };
}

test('동기화: 폰에서 바꾼 것이 다른 기기에 나타나고, 서로의 변경이 합쳐진다', async () => {
  const { A, B } = await twoDevices();
  A.edit((s) => { s.settings = L.normalizeSettings({ dislikes: ['당근'] }); s.history.push({ name: '피자', at: 10 }); }, T0);
  const r1 = await A.sync();
  assert.deepEqual([r1.pushed, r1.rev], [true, 1]);
  B.edit((s) => { s.history.push({ name: '라면', at: 20 }); s.hidden = ['김치찌개']; }, T0 + 5);
  const r2 = await B.sync();
  assert.equal(r2.pushed, true);
  assert.deepEqual(B.state.settings.dislikes, ['당근'], 'A의 설정이 B에 들어옴');
  assert.deepEqual(B.state.history.map((h) => h.name), ['피자', '라면']);
  await A.sync();
  assert.deepEqual(A.state.hidden, ['김치찌개'], 'B의 변경이 A에 들어옴');
  assert.deepEqual(A.state.history.map((h) => h.name), ['피자', '라면']);
  const r3 = await A.sync();
  assert.deepEqual([r3.pushed, r3.pulledNew], [false, false], '바뀐 게 없으면 올리지 않는다');
});

test('동기화: 한 기기에서 지운 기록은 다른 기기에서도 사라진다 (다시 살아나지 않음)', async () => {
  const { A, B } = await twoDevices();
  A.edit((s) => { s.history.push({ name: '피자', at: 10 }, { name: '라면', at: 20 }); }, T0);
  await A.sync(); await B.sync();
  assert.equal(B.state.history.length, 2);
  B.edit((s) => { s.history = s.history.filter((h) => h.name !== '피자'); }, T0 + 5);
  await B.sync(); await A.sync();
  assert.deepEqual(A.state.history.map((h) => h.name), ['라면']);
  await A.sync(); await B.sync();
  assert.deepEqual(B.state.history.map((h) => h.name), ['라면']);
});

test('동기화: 같은 설정을 두 기기에서 따로 바꾸면 나중에 바꾼 쪽이 이긴다', async () => {
  const { A, B } = await twoDevices();
  A.edit((s) => { s.settings = L.normalizeSettings({ dislikes: ['당근'] }); }, T0);
  B.edit((s) => { s.settings = L.normalizeSettings({ dislikes: ['오이'] }); }, T0 + 100);
  await A.sync(); await B.sync(); await A.sync();
  assert.deepEqual(A.state.settings.dislikes, ['오이']);
  assert.deepEqual(B.state.settings.dislikes, ['오이']);
});

test('동기화: 그 사이 다른 기기가 올렸으면(rev 충돌) 다시 받아서 합친 뒤 올린다', async () => {
  const { fb, A, B } = await twoDevices();
  A.edit((s) => { s.history.push({ name: '피자', at: 10 }); }, T0);
  await A.sync();
  B.edit((s) => { s.history.push({ name: '라면', at: 20 }); }, T0 + 5);
  // B가 받은 직후, 올리기 직전에 A가 먼저 올리는 상황을 만든다
  fb.hooks.beforeUpdate = () => {
    A.edit((s) => { s.history.push({ name: '김밥', at: 30 }); }, T0 + 6);
    const row = fb.rows.get([...fb.rows.keys()][0]);
    fb.rows.set([...fb.rows.keys()][0], { doc: A.doc(), rev: row.rev + 1 });
  };
  const r = await B.sync();
  assert.equal(r.pushed, true);
  assert.deepEqual(B.state.history.map((h) => h.name).sort(), ['김밥', '라면', '피자'].sort(), '충돌 후에도 아무것도 잃지 않는다');
});

test('동기화: 계속 충돌하면 3번 시도 후 포기한다', async () => {
  const { fb, B } = await twoDevices();
  B.edit((s) => { s.history.push({ name: '라면', at: 20 }); }, T0);
  await B.sync();
  B.edit((s) => { s.history.push({ name: '피자', at: 30 }); }, T0 + 1);
  const bump = () => { const k = [...fb.rows.keys()][0]; const row = fb.rows.get(k); fb.rows.set(k, { doc: row.doc, rev: row.rev + 1 }); };
  const orig = fb.fetch;
  let patches = 0;
  const client = S.createClient({ url: URL_OK, key: KEY_OK, fetch: async (url, o = {}) => { if (o.method === 'PATCH') { patches++; bump(); } return orig(url, o); } });
  await assert.rejects(() => S.syncOnce({ client, session: B.session, getLocal: B.doc, applyMerged: () => {} }), (e) => e.kind === 'conflict');
  assert.equal(patches, 3);
});

test('동기화: 서버에 깨진 데이터가 있어도 내 데이터는 지켜진다', async () => {
  const { fb, client, A } = await twoDevices();
  A.edit((s) => { s.history.push({ name: '피자', at: 10 }); }, T0);
  fb.rows.set([...fb.users.values()][0].id, { doc: { v: 99, garbage: true }, rev: 4 });
  const r = await A.sync();
  assert.equal(r.pushed, true);
  assert.deepEqual(A.state.history.map((h) => h.name), ['피자']);
  assert.equal(S.normalizeDoc(fb.rows.get([...fb.users.values()][0].id).doc).history.entries.length, 1);
  assert.ok(client.configured);
});

test('보안: 요청마다 공개 키만 보내고, 다른 사람 행은 읽지도 쓰지도 못한다', async () => {
  const { fb, client, A } = await twoDevices();
  A.edit((s) => { s.history.push({ name: '피자', at: 10 }); }, T0);
  await A.sync();
  for (const c of fb.log) {
    assert.equal(c.headers.apikey, KEY_OK);
    assert.ok(!JSON.stringify(c).includes('service_role'));
  }
  const other = await client.signUp('other@example.com', 'password1');
  assert.equal(await client.pull(other.session), null, '다른 사용자는 내 행을 못 본다');
  const mine = [...fb.users.values()][0];
  const forged = { ...other.session, user: { ...other.session.user, id: mine.id } };   // 남의 id 를 사칭해도 토큰이 다르면 막힘
  assert.equal(await client.pull(forged), null);
  await assert.rejects(() => client.create(forged, A.doc()), (e) => e.kind === 'server' || e.kind === 'auth');
  await assert.rejects(() => client.pull({ ...other.session, user: { id: "x' or 1=1", email: '' } }), (e) => e.kind === 'auth', 'uuid 모양이 아니면 요청을 보내지 않는다');
});

test('동기화: 만료된 토큰은 auth 오류로 구분된다', async () => {
  const { client, A } = await twoDevices();
  A.session = { ...A.session, access_token: 'expired-token' };
  await assert.rejects(() => A.sync(), (e) => e.kind === 'auth');
  assert.ok(client);
});

test('클라우드 데이터 삭제: 내 행만 지운다', async () => {
  const { fb, client, A, B } = await twoDevices();
  A.edit((s) => { s.history.push({ name: '피자', at: 10 }); }, T0);
  await A.sync();
  assert.equal(fb.rows.size, 1);
  await client.remove(B.session);
  assert.equal(fb.rows.size, 0);
});
