/*
 * sync.js — 로그인 + 클라우드 동기화 (Supabase). 설정하지 않으면 앱은 지금처럼 이 기기 안에서만 동작합니다.
 *
 * 구조 (위에서 아래로 의존)
 *   1) 합치기(순수 함수): 두 기기의 데이터를 어떻게 하나로 합칠지 — 서버 없이 테스트 가능
 *   2) 변경 추적(순수 함수): 어떤 항목이 언제 바뀌었는지 기록
 *   3) 서버 통신(createClient): 로그인·저장·불러오기. fetch 를 바깥에서 넣어 주므로 가짜 fetch 로 테스트 가능
 *   4) syncOnce: "받아서 → 합치고 → 올리기" 한 번의 흐름 (동시에 다른 기기가 올렸으면 다시 시도)
 *
 * 합치기 규칙
 *   - 설정 / 내 메뉴 / 숨긴 메뉴 / 넘긴 횟수: 항목별로 '나중에 바꾼 쪽'이 이김 (last-write-wins)
 *   - 먹은 기록: 양쪽 기록을 모두 합침. 지운 기록은 '지웠다는 표시(tombstone)'를 남겨서 다시 살아나지 않게 함
 *   - 한계: 기기 시계가 크게 틀리면 '나중'의 판단이 틀릴 수 있음
 *
 * 보안
 *   - 앱에 넣는 키는 '공개용 키(anon/publishable)'뿐. 비밀 키(service_role / sb_secret_)는 거부함
 *   - 내 데이터만 읽고 쓰게 막는 것은 서버(DB)의 행 단위 보안(RLS)이 담당. 앞단 코드는 그것을 믿지 않고 한 번 더 걸러서 씀
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./logic.js'));
  else root.MenuSync = factory(root.MenuLogic);
})(globalThis, function (Logic) {
  'use strict';

  const SECTIONS = ['settings', 'custom', 'hidden', 'skips'];
  const HISTORY_LIMIT = 500;
  const DELETED_LIMIT = 1000;
  const DOC_VERSION = 1;
  const TABLE = 'app_state';

  const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
  const num = (x) => (Number.isFinite(x) && x > 0 ? x : 0);
  const keyOf = (h) => `${h.name}@${h.at}`;
  const stable = (v) => JSON.stringify(v);

  // ---------- 1) 문서 만들기 / 정리 ----------
  function cleanSkips(raw) {
    const out = {};
    if (isObj(raw)) for (const [k, v] of Object.entries(raw)) if (Number.isFinite(v) && v > 0 && k.length <= 100) out[k] = Math.min(v, 1000);
    return out;
  }
  function cleanHistory(raw) {
    const list = Array.isArray(raw)
      ? raw.filter((h) => isObj(h) && typeof h.name === 'string' && h.name.length <= 100 && Number.isFinite(h.at)).map((h) => ({ name: h.name, at: h.at }))
      : [];
    return list;
  }
  const cleanDeleted = (raw) => (Array.isArray(raw)
    ? [...new Set(raw.filter((k) => typeof k === 'string' && k.length <= 120))].slice(-DELETED_LIMIT) : []);

  const cleaners = {
    settings: (v) => Logic.normalizeSettings(v),
    custom: (v) => Logic.normalizeCustomMenus(v),
    hidden: (v) => Logic.normalizeHidden(v),
    skips: cleanSkips,
  };
  const emptyValue = (sec) => cleaners[sec](undefined);

  /** 앱 상태 + 변경 시각 → 올릴 문서. state: { settings, custom, hidden, skips, history } */
  function buildDoc(state, meta) {
    const m = normalizeMeta(meta);
    const doc = { v: DOC_VERSION };
    for (const sec of SECTIONS) doc[sec] = { value: cleaners[sec](state[sec]), at: m.at[sec] };
    doc.history = finishHistory(cleanHistory(state.history), m.deleted);
    return doc;
  }

  function finishHistory(entries, deleted) {
    const gone = new Set(deleted);
    const seen = new Set();
    const kept = [];
    for (const h of entries) {
      const k = keyOf(h);
      if (gone.has(k) || seen.has(k)) continue;
      seen.add(k); kept.push(h);
    }
    kept.sort((a, b) => a.at - b.at || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return { entries: kept.slice(-HISTORY_LIMIT), deleted: [...deleted] };
  }

  /** 서버에서 받은(= 믿을 수 없는) 문서를 안전한 모양으로 정리. 쓸 수 없으면 null */
  function normalizeDoc(raw) {
    if (!isObj(raw) || raw.v !== DOC_VERSION) return null;
    const doc = { v: DOC_VERSION };
    for (const sec of SECTIONS) {
      const s = isObj(raw[sec]) ? raw[sec] : {};
      doc[sec] = { value: cleaners[sec](s.value), at: num(s.at) };
    }
    const h = isObj(raw.history) ? raw.history : {};
    doc.history = finishHistory(cleanHistory(h.entries), cleanDeleted(h.deleted));
    return doc;
  }

  /** 문서 → 앱 상태 */
  function docToState(doc) {
    return {
      settings: doc.settings.value, custom: doc.custom.value, hidden: doc.hidden.value, skips: doc.skips.value,
      history: doc.history.entries.map((h) => ({ name: h.name, at: h.at })),
    };
  }

  // ---------- 합치기 ----------
  /** 두 문서를 하나로. remote 가 두 번째라서, 시각이 같고 값이 다르면 remote 가 이김 */
  function mergeDocs(local, remote) {
    const a = normalizeDoc(local);
    const b = normalizeDoc(remote);
    if (!a) return b;
    if (!b) return a;
    const out = { v: DOC_VERSION };
    for (const sec of SECTIONS) out[sec] = a[sec].at > b[sec].at ? a[sec] : b[sec];
    const deleted = cleanDeleted([...a.history.deleted, ...b.history.deleted]);
    out.history = finishHistory([...a.history.entries, ...b.history.entries], deleted);
    return normalizeDoc(out);
  }

  const sameDoc = (a, b) => !!a && !!b && stable(normalizeDoc(a)) === stable(normalizeDoc(b));

  // ---------- 2) 변경 추적 ----------
  function normalizeMeta(raw) {
    const r = isObj(raw) ? raw : {};
    const at = {};
    for (const sec of SECTIONS) at[sec] = num(isObj(r.at) ? r.at[sec] : 0);
    const snap = isObj(r.snap) ? { ...r.snap } : null;
    return { at, deleted: cleanDeleted(r.deleted), snap };
  }

  function snapshotOf(state) {
    const snap = {};
    for (const sec of SECTIONS) snap[sec] = stable(cleaners[sec](state[sec]));
    snap.hist = cleanHistory(state.history).map(keyOf);
    return snap;
  }

  /**
   * 마지막으로 본 상태(snap)와 지금 상태를 비교해서, 바뀐 항목의 시각을 지금으로 올리고 지운 기록은 tombstone 으로 남긴다.
   * 처음이면(snap 없음) 기본값과 다른 항목만 '지금'으로 표시 → 이미 쓰던 데이터가 빈 서버 데이터에 지지 않게 함.
   */
  function trackChanges(metaRaw, state, now) {
    const meta = normalizeMeta(metaRaw);
    const snap = snapshotOf(state);
    const prev = meta.snap;
    let changed = false;
    for (const sec of SECTIONS) {
      const differs = prev ? prev[sec] !== snap[sec] : snap[sec] !== stable(emptyValue(sec));
      if (differs) { meta.at[sec] = now; changed = true; }
    }
    if (prev && Array.isArray(prev.hist)) {
      const nowKeys = new Set(snap.hist);
      const removed = prev.hist.filter((k) => !nowKeys.has(k));
      const added = snap.hist.some((k) => !prev.hist.includes(k));
      if (removed.length) { meta.deleted = cleanDeleted([...meta.deleted, ...removed]); changed = true; }
      if (added) changed = true;
    } else if (snap.hist.length) changed = true;
    meta.snap = snap;
    return { meta, changed };
  }

  /** 서버에서 받아 합친 결과를 '내 기기 상태'로 받아들였음을 기록 (그 자체는 '내가 바꾼 것'이 아니므로 시각을 올리지 않음) */
  function adoptDoc(doc) {
    const state = docToState(doc);
    const meta = { at: {}, deleted: doc.history.deleted.slice(), snap: snapshotOf(state) };
    for (const sec of SECTIONS) meta.at[sec] = doc[sec].at;
    return { state, meta };
  }

  // ---------- 3) 서버 통신 ----------
  const URL_RE = /^https:\/\/[a-z0-9-]{3,40}\.supabase\.co$/;

  /** 공개용 키인지 확인: 비밀 키(sb_secret_…, role=service_role 인 JWT)는 거부 */
  function isPublicKey(key) {
    if (typeof key !== 'string' || key.length < 20 || key.length > 600 || /\s/.test(key)) return false;
    if (key.startsWith('sb_secret_')) return false;
    if (key.startsWith('sb_publishable_')) return true;
    const parts = key.split('.');
    if (parts.length !== 3) return false;
    try {
      const json = typeof atob === 'function' ? atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')) : Buffer.from(parts[1], 'base64url').toString();
      const role = JSON.parse(json).role;
      return role === 'anon';
    } catch (e) { return false; }
  }

  const MESSAGES = {
    invalid_credentials: '이메일 또는 비밀번호가 맞지 않아요.',
    email_not_confirmed: '이메일 인증이 아직 안 됐어요. 받은 메일의 링크를 눌러 주세요.',
    user_already_exists: '이미 가입된 이메일이에요. 로그인해 주세요.',
    weak_password: '비밀번호가 너무 약해요. 8자 이상으로 만들어 주세요.',
    validation_failed: '이메일 형식을 확인해 주세요.',
    over_request_rate_limit: '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.',
    over_email_send_rate_limit: '인증 메일을 너무 자주 보냈어요. 잠시 후 다시 시도해 주세요.',
    signup_disabled: '지금은 새로 가입할 수 없어요.',
  };

  class SyncError extends Error {
    constructor(kind, message) { super(message); this.name = 'SyncError'; this.kind = kind; }   // kind: auth | conflict | network | server | config
  }

  function createClient({ url, key, fetch: doFetch, now = Date.now }) {
    const base = String(url || '').replace(/\/+$/, '');
    const configured = URL_RE.test(base) && isPublicKey(key) && typeof doFetch === 'function';

    async function call(path, { method = 'GET', body, token, prefer } = {}) {
      if (!configured) throw new SyncError('config', '로그인 기능이 설정되지 않았어요.');
      const headers = { apikey: key, Authorization: `Bearer ${token || key}` };
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      if (prefer) headers.Prefer = prefer;
      let res;
      try { res = await doFetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }); }
      catch (e) { throw new SyncError('network', '서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.'); }
      let data = null;
      try { data = res.status === 204 ? null : await res.json(); } catch (e) { data = null; }
      return { status: res.status, ok: res.ok, data };
    }

    function authError(r) {
      const code = isObj(r.data) ? (r.data.error_code || r.data.code) : null;
      if (r.status === 429) return new SyncError('server', MESSAGES.over_request_rate_limit);
      const msg = MESSAGES[code];
      if (msg) return new SyncError('auth', msg);
      return new SyncError(r.status >= 500 ? 'server' : 'auth', '요청에 실패했어요. 잠시 후 다시 시도해 주세요.');
    }

    function toSession(data) {
      if (!isObj(data) || typeof data.access_token !== 'string' || typeof data.refresh_token !== 'string' || !isObj(data.user)) return null;
      const exp = Number.isFinite(data.expires_at) ? data.expires_at : Math.floor(now() / 1000) + (Number(data.expires_in) || 3600);
      return { access_token: data.access_token, refresh_token: data.refresh_token, expires_at: exp, user: { id: String(data.user.id), email: String(data.user.email || '') } };
    }

    const uuid = (s) => /^[0-9a-f-]{36}$/i.test(s.user.id);

    return {
      configured,
      async signUp(email, password) {
        const r = await call('/auth/v1/signup', { method: 'POST', body: { email, password } });
        if (!r.ok) throw authError(r);
        const session = toSession(r.data);
        return session ? { session } : { needsConfirm: true };   // 이메일 인증이 켜져 있으면 세션이 바로 오지 않음
      },
      async signIn(email, password) {
        const r = await call('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
        if (!r.ok) throw authError(r);
        const session = toSession(r.data);
        if (!session) throw new SyncError('server', '로그인 응답을 이해하지 못했어요.');
        return { session };
      },
      async refresh(session) {
        const r = await call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: session.refresh_token } });
        if (!r.ok) throw (r.status === 400 || r.status === 401 ? new SyncError('auth', '로그인이 만료됐어요. 다시 로그인해 주세요.') : authError(r));
        const next = toSession(r.data);
        if (!next) throw new SyncError('server', '로그인 응답을 이해하지 못했어요.');
        return next;
      },
      async signOut(session) {
        try { await call('/auth/v1/logout', { method: 'POST', token: session.access_token }); } catch (e) { /* 실패해도 이 기기에서는 로그아웃 */ }
      },
      /** 만료가 가까우면 새로 받아서 돌려줌. (바뀌었으면 호출한 쪽이 저장해야 함) */
      async fresh(session) {
        return session.expires_at - 60 > Math.floor(now() / 1000) ? session : this.refresh(session);
      },
      async pull(session) {
        if (!uuid(session)) throw new SyncError('auth', '로그인 정보가 올바르지 않아요.');
        const r = await call(`/rest/v1/${TABLE}?select=doc,rev&user_id=eq.${session.user.id}`, { token: session.access_token });
        if (r.status === 401) throw new SyncError('auth', '로그인이 만료됐어요. 다시 로그인해 주세요.');
        if (!r.ok || !Array.isArray(r.data)) throw new SyncError('server', '저장된 데이터를 불러오지 못했어요.');
        const row = r.data[0];
        return row && Number.isInteger(row.rev) ? { doc: row.doc, rev: row.rev } : null;
      },
      async create(session, doc) {
        const r = await call(`/rest/v1/${TABLE}`, { method: 'POST', token: session.access_token, prefer: 'return=representation', body: { user_id: session.user.id, doc, rev: 1 } });
        if (r.status === 409) throw new SyncError('conflict', '다른 기기에서 먼저 올렸어요.');
        if (r.status === 401) throw new SyncError('auth', '로그인이 만료됐어요. 다시 로그인해 주세요.');
        if (!r.ok) throw new SyncError('server', '데이터를 올리지 못했어요.');
        return { rev: 1 };
      },
      /** rev 가 내가 본 것과 같을 때만 덮어씀. 그 사이 다른 기기가 올렸다면 conflict */
      async update(session, doc, rev) {
        const r = await call(`/rest/v1/${TABLE}?user_id=eq.${session.user.id}&rev=eq.${rev}`, {
          method: 'PATCH', token: session.access_token, prefer: 'return=representation',
          body: { doc, rev: rev + 1, updated_at: new Date(now()).toISOString() },
        });
        if (r.status === 401) throw new SyncError('auth', '로그인이 만료됐어요. 다시 로그인해 주세요.');
        if (!r.ok) throw new SyncError('server', '데이터를 올리지 못했어요.');
        if (!Array.isArray(r.data) || !r.data.length) throw new SyncError('conflict', '다른 기기에서 먼저 올렸어요.');
        return { rev: rev + 1 };
      },
      async remove(session) {
        const r = await call(`/rest/v1/${TABLE}?user_id=eq.${session.user.id}`, { method: 'DELETE', token: session.access_token });
        if (r.status === 401) throw new SyncError('auth', '로그인이 만료됐어요. 다시 로그인해 주세요.');
        if (!r.ok) throw new SyncError('server', '데이터를 지우지 못했어요.');
      },
    };
  }

  // ---------- 4) 한 번의 동기화 ----------
  /**
   * 받기 → 합치기 → (바뀌었으면) 올리기. 그 사이 다른 기기가 올렸으면(conflict) 처음부터 다시, 최대 3번.
   *  getLocal(): 지금 내 기기의 문서   applyMerged(doc): 합친 결과를 내 기기에 반영
   * 돌려주는 값: { rev, pushed, pulledNew }
   */
  async function syncOnce({ client, session, getLocal, applyMerged }) {
    let lastError = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const row = await client.pull(session);
        const local = getLocal();
        if (!row) {
          const r = await client.create(session, local);
          return { rev: r.rev, pushed: true, pulledNew: false };
        }
        const remote = normalizeDoc(row.doc);
        const merged = remote ? mergeDocs(local, remote) : normalizeDoc(local);
        const changedHere = !sameDoc(merged, local);
        applyMerged(merged);
        if (remote && sameDoc(merged, remote)) return { rev: row.rev, pushed: false, pulledNew: changedHere };
        const r = await client.update(session, merged, row.rev);
        return { rev: r.rev, pushed: true, pulledNew: changedHere };
      } catch (e) {
        if (e instanceof SyncError && e.kind === 'conflict') { lastError = e; continue; }
        throw e;
      }
    }
    throw lastError || new SyncError('conflict', '다른 기기와 동시에 바뀌어서 잠시 후 다시 시도해 주세요.');
  }

  return {
    SECTIONS, HISTORY_LIMIT, DELETED_LIMIT, DOC_VERSION, TABLE, SyncError,
    buildDoc, normalizeDoc, docToState, mergeDocs, sameDoc,
    normalizeMeta, trackChanges, adoptDoc, snapshotOf,
    isPublicKey, createClient, syncOnce,
  };
});
