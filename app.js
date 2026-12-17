/*
 * app.js — 화면 그리기 + 클릭 처리 + 저장.
 * 계산(추천, 제외, 가중치, 입력 검사, 지도 주소)은 logic.js, 메뉴 데이터는 data.js에 있고
 * 여기서는 그것들을 '연결'만 합니다.
 *
 * 구조: 상태(state, ui) → render() 가 화면 전체를 다시 그림 → 클릭하면 상태를 바꾸고 다시 render()
 */
(function () {
  'use strict';

  const { CATEGORIES, INGREDIENT_GROUPS } = MenuData;
  const L = MenuLogic;
  const CONFIG = window.MENU_CONFIG || {};
  const PLACES_URL = typeof CONFIG.placesApi === 'string' && CONFIG.placesApi
    ? `${CONFIG.placesApi.replace(/\/+$/, '')}/api/places` : null;   // 설정돼 있을 때만 '주변 식당 보기'를 켬
  const CAT = Object.fromEntries(CATEGORIES.map((c) => [c.key, c]));
  const STORE_KEY = 'menuPicker.v1';   // 예전 버전 저장값도 그대로 읽을 수 있게 이름을 유지
  const HISTORY_LIMIT = 500;
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- 저장 (localStorage). 막혀 있는 환경이면 메모리에만 보관 ----------
  const storage = (() => {
    try {
      const probe = '__menuPicker_probe';
      window.localStorage.setItem(probe, '1');
      window.localStorage.removeItem(probe);
      return { persistent: true, get: (k) => window.localStorage.getItem(k), set: (k, v) => window.localStorage.setItem(k, v) };
    } catch (e) {
      const mem = {};
      return { persistent: false, get: (k) => (k in mem ? mem[k] : null), set: (k, v) => { mem[k] = v; } };
    }
  })();

  function load() {
    let raw = {};
    try { raw = JSON.parse(storage.get(STORE_KEY) || '{}') || {}; } catch (e) { raw = {}; }
    const history = Array.isArray(raw.history)
      ? raw.history.filter((h) => h && typeof h.name === 'string' && Number.isFinite(h.at)).map((h) => ({ name: h.name, at: h.at }))
      : [];
    const skips = {};
    if (raw.skips && typeof raw.skips === 'object') {
      for (const [k, v] of Object.entries(raw.skips)) if (Number.isFinite(v) && v > 0) skips[k] = v;
    }
    return {
      settings: L.normalizeSettings(raw.settings),
      history,
      skips,
      categories: Array.isArray(raw.categories) ? raw.categories.filter((k) => CAT[k]) : [],
      custom: L.normalizeCustomMenus(raw.custom),   // 내가 추가한 메뉴
      hidden: L.normalizeHidden(raw.hidden),        // 내가 숨긴 기본 메뉴 이름
    };
  }

  const state = load();
  /** 이 기기에 저장 (localStorage). 클라우드 변경 추적은 하지 않음 */
  function persist() {
    try {
      storage.set(STORE_KEY, JSON.stringify({
        v: 1, settings: state.settings, history: state.history, skips: state.skips,
        categories: state.categories, custom: state.custom, hidden: state.hidden,
      }));
    } catch (e) { /* 저장 공간이 없어도 앱은 계속 동작 */ }
  }
  /** 사용자가 바꾼 뒤에 부르는 저장: 이 기기에 저장 + (로그인돼 있으면) 클라우드에 올릴 변경으로 기록 */
  function save() { persist(); track(); }

  // 화면에서만 쓰는 임시 상태 (저장하지 않음)
  const ui = {
    tab: 'pick',
    enter: false,         // 탭을 바꿨을 때만 '스르륵' 나타나는 효과
    phase: 'idle',        // idle → rolling → picked → done
    current: null,        // 지금 보여주는 메뉴
    avoid: [],            // 이번에 이미 넘긴 메뉴 이름들
    cycled: false,
    lastEaten: null,      // '되돌리기'용
    prefTab: 'dislike',   // 설정: 'dislike' | 'like'
    exclOpen: false,
    confirm: null,        // 'history' | 'reset' | 'del:메뉴이름' (두 번 눌러야 실행)
    rollTimer: null,
    pop: false,
    menuFilter: state.custom.length ? 'mine' : 'korean',
    formOpen: false,
    form: null,
    notice: null,
    places: { status: 'idle', items: [], error: '', name: '' },   // 주변 식당 검색 상태
    backup: null,         // null | 'export' | 'import'
    importText: '',
    importError: null,
    importPending: null,  // 검사를 통과한 백업 (덮어쓰기 확인 대기)
    partner: null,        // 둘이 정하기: 지금 같이 정하는 상대의 설정 { dislikes, vegLevel } (저장하지 않음)
    invite: null,         // 둘이 정하기: 링크로 받은, 아직 수락 전인 상대 설정
    duoOpen: false,       // '둘이 정하기' 패널 열림
    duoLink: '',          // 내가 만든 보내기 링크
    cloud: { mode: 'in', email: '', password: '', showPw: false, busy: false, syncing: false, error: '', info: '' },   // 로그인·동기화 화면 상태 (비밀번호는 메모리에만)
  };
  let placesToken = 0;    // 늦게 도착한 옛 검색 결과를 버리기 위한 번호

  // ---------- 로그인 + 클라우드 동기화 (sync.js, 설정(config.js)이 있을 때만 켜짐) ----------
  const SYNC = window.MenuSync;
  const SB = CONFIG.supabase || {};
  const cloudClient = SYNC ? SYNC.createClient({ url: SB.url, key: SB.key, fetch: window.fetch.bind(window) }) : null;
  const CLOUD_ON = !!(cloudClient && cloudClient.configured);
  const META_KEY = 'menuPicker.meta.v1';     // 항목별 '언제 바뀌었나' 기록
  const AUTH_KEY = 'menuPicker.auth.v1';     // 로그인 세션 (이 기기의 localStorage 에만 저장)
  const LAST_USER_KEY = 'menuPicker.lastUser';

  const readJson = (key) => { try { return JSON.parse(storage.get(key) || 'null'); } catch (e) { return null; } };
  const writeJson = (key, value) => { try { storage.set(key, JSON.stringify(value)); } catch (e) { /* 무시 */ } };
  let meta = CLOUD_ON ? SYNC.normalizeMeta(readJson(META_KEY)) : null;
  let auth = null;   // { session, lastSyncAt }
  if (CLOUD_ON) {
    const a = readJson(AUTH_KEY);
    if (a && a.session && typeof a.session.access_token === 'string' && typeof a.session.refresh_token === 'string' && a.session.user && typeof a.session.user.id === 'string') {
      auth = { session: a.session, lastSyncAt: Number.isFinite(a.lastSyncAt) ? a.lastSyncAt : 0 };
    }
  }
  const saveMeta = () => { if (CLOUD_ON) writeJson(META_KEY, meta); };
  const saveAuth = () => writeJson(AUTH_KEY, auth);   // auth 가 null 이면 'null' 이 저장돼 로그아웃 상태가 됨
  const syncState = () => ({ settings: state.settings, custom: state.custom, hidden: state.hidden, skips: state.skips, history: state.history });

  /** 마지막으로 본 상태와 비교해서 바뀐 항목을 기록하고, 로그인돼 있으면 잠시 뒤 올림 */
  function track() {
    if (!CLOUD_ON) return;
    const r = SYNC.trackChanges(meta, syncState(), Date.now());
    meta = r.meta; saveMeta();
    if (r.changed && auth) scheduleSync(2500);
  }
  if (CLOUD_ON) { const r = SYNC.trackChanges(meta, syncState(), Date.now()); meta = r.meta; saveMeta(); }

  let syncTimer = null;
  let syncing = false;
  let syncAgain = false;
  let lastSyncTry = 0;
  const scheduleSync = (ms) => { clearTimeout(syncTimer); syncTimer = setTimeout(() => runSync(), ms); };
  const redrawIfSettings = () => { if (ui.tab === 'settings' && !(document.activeElement && document.activeElement.matches('input'))) render(); };

  /** 합친 결과를 이 기기 상태로 받아들임 (내가 바꾼 것이 아니므로 변경 시각은 올리지 않음) */
  function applyMerged(doc) {
    const a = SYNC.adoptDoc(doc);
    state.settings = a.state.settings; state.custom = a.state.custom; state.hidden = a.state.hidden;
    state.skips = a.state.skips; state.history = a.state.history;
    meta = a.meta; saveMeta(); persist();
  }

  async function runSync() {
    if (!CLOUD_ON || !auth) return;
    if (syncing) { syncAgain = true; return; }
    syncing = true; lastSyncTry = Date.now();
    ui.cloud.syncing = true; redrawIfSettings();
    try {
      const fresh = await cloudClient.fresh(auth.session);
      if (fresh !== auth.session) { auth = { ...auth, session: fresh }; saveAuth(); }
      const before = JSON.stringify([state.settings, state.custom, state.hidden, state.history]);
      await SYNC.syncOnce({
        client: cloudClient, session: auth.session,
        getLocal: () => SYNC.buildDoc(syncState(), meta),
        applyMerged,
      });
      auth = { ...auth, lastSyncAt: Date.now() }; saveAuth();
      ui.cloud.error = '';
      if (before !== JSON.stringify([state.settings, state.custom, state.hidden, state.history])) { resetPick(); render(); }
    } catch (e) {
      if (e && e.kind === 'auth') { auth = null; saveAuth(); ui.cloud.error = `${e.message}`; }
      else if (e && e.kind === 'network') ui.cloud.error = '지금은 서버에 연결할 수 없어요. 나중에 자동으로 다시 시도할게요.';
      else ui.cloud.error = (e && e.message) || '동기화에 실패했어요.';
    } finally {
      syncing = false; ui.cloud.syncing = false;
      redrawIfSettings();
      if (syncAgain) { syncAgain = false; scheduleSync(800); }
    }
  }

  const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
  async function cloudSubmit() {
    const c = ui.cloud;
    if (c.busy) return;
    const email = c.email.trim();
    c.error = ''; c.info = '';
    if (!EMAIL_RE.test(email) || email.length > 254) { c.error = '이메일 형식을 확인해 주세요.'; render(); return; }
    if (c.password.length < 8) { c.error = '비밀번호는 8자 이상이에요.'; render(); return; }
    if (new TextEncoder().encode(c.password).length > 72) { c.error = '비밀번호가 너무 길어요. (최대 72바이트)'; render(); return; }
    c.busy = true; render();
    try {
      const res = c.mode === 'up' ? await cloudClient.signUp(email, c.password) : await cloudClient.signIn(email, c.password);
      if (res.needsConfirm) { c.info = '인증 메일을 보냈어요. 메일의 링크를 누른 뒤 로그인해 주세요.'; c.mode = 'in'; return; }
      const prevUser = storage.get(LAST_USER_KEY);
      if (prevUser && prevUser !== res.session.user.id) {
        // 다른 계정으로 로그인하면 이 기기에 남은 이전 계정의 데이터가 새 계정에 섞여 올라가지 않게 비움
        state.settings = L.normalizeSettings({}); state.history = []; state.skips = {}; state.custom = []; state.hidden = [];
        meta = SYNC.normalizeMeta(null); persist();
        c.info = '다른 계정으로 로그인해서, 이 기기에 있던 이전 계정의 데이터는 비웠어요.';
      }
      try { storage.set(LAST_USER_KEY, res.session.user.id); } catch (e) { /* 무시 */ }
      auth = { session: res.session, lastSyncAt: 0 }; saveAuth();
      const r = SYNC.trackChanges(meta, syncState(), Date.now()); meta = r.meta; saveMeta();
      c.password = ''; c.showPw = false;
    } catch (e) {
      c.error = (e && e.message) || '요청에 실패했어요.';
    } finally { c.busy = false; render(); }
    if (auth) runSync();
  }

  async function cloudSignOut() {
    const session = auth && auth.session;
    auth = null; saveAuth();
    ui.cloud.error = ''; ui.cloud.info = '로그아웃했어요. 이 기기의 데이터는 그대로 남아 있어요.';
    render();
    if (session) cloudClient.signOut(session);
  }

  async function cloudDelete() {
    ui.confirm = null;
    try {
      const fresh = await cloudClient.fresh(auth.session);
      auth = { ...auth, session: fresh }; saveAuth();
      await cloudClient.remove(auth.session);
      ui.cloud.error = ''; ui.cloud.info = '클라우드에 저장된 내 데이터를 지웠어요. (이 기기의 데이터는 그대로예요. 다시 동기화하면 새로 올라가요.)';
    } catch (e) { ui.cloud.error = (e && e.message) || '지우지 못했어요.'; }
    render();
  }

  if (CLOUD_ON) {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && auth && Date.now() - lastSyncTry > 30000) runSync(); });
    window.addEventListener('online', () => { if (auth) scheduleSync(500); });
  }

  // ---------- 둘이 정하기: 상대 설정은 '이번 접속 동안만' 기억 (sessionStorage, 앱을 닫으면 사라짐) ----------
  const DUO_KEY = 'menuPicker.duo';
  const sess = (() => { try { return window.sessionStorage; } catch (e) { return null; } })();
  function saveDuo() {
    try {
      if (!sess) return;
      if (ui.partner) sess.setItem(DUO_KEY, JSON.stringify(ui.partner)); else sess.removeItem(DUO_KEY);
    } catch (e) { /* 저장이 막혀 있어도 동작에는 문제 없음 */ }
  }
  try { ui.partner = L.normalizePartner(JSON.parse((sess && sess.getItem(DUO_KEY)) || 'null')); } catch (e) { ui.partner = null; }

  /** 추천에 실제로 쓰는 설정: 같이 정하는 중이면 내 설정 + 상대 설정 */
  const effectiveSettings = () => (ui.partner ? L.mergeWithPartner(state.settings, ui.partner) : state.settings);

  /** 주소 뒤(#...)에 둘이 정하기 링크가 있으면 '수락 대기'로 올리고, 주소에서는 지운다(새로고침해도 다시 묻지 않게) */
  function readInvite() {
    const partner = L.parseDuoHash(location.hash);
    if (!partner) return false;
    ui.invite = partner;
    ui.tab = 'pick';
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* 무시 */ }
    return true;
  }

  const DIET_DESC = {
    none: '모든 메뉴에서 골라요.',
    veg: '고기가 든 메뉴를 빼요. 단계는 아래에서 고를 수 있어요.',
    diet: '비교적 가벼운 메뉴만 추천해요.',
    bulk: '단백질이 많고 든든한 메뉴만 추천해요.',
  };
  const VEG_DESC = {
    vegan: '고기·해산물·계란·유제품이 든 메뉴를 빼요.',
    ovolacto: '고기·해산물이 든 메뉴를 빼요. 계란·유제품은 괜찮아요.',
    pesco: '고기가 든 메뉴만 빼요. 해산물·계란·유제품은 괜찮아요.',
  };

  // ---------- 작은 도우미 ----------
  /**
   * h('button', {class:'chip'}, '글자') 처럼 요소를 만드는 함수.
   * 글자는 textContent 방식(createTextNode)으로 넣기 때문에 사용자가 입력한 이름에 <script> 같은 게 있어도 실행되지 않습니다.
   * vars: CSS 변수 (예: { '--h': 30 })
   */
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k.startsWith('aria-')) { if (v != null) el.setAttribute(k, String(v)); continue; }
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'vars') for (const [name, val] of Object.entries(v)) el.style.setProperty(name, String(val));
      else el.setAttribute(k, v === true ? '' : v);
    }
    const add = (c) => {
      if (c == null || c === false) return;
      if (Array.isArray(c)) c.forEach(add);
      else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    };
    children.forEach(add);
    return el;
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const dot = (cx, cy) => ['circle', { cx, cy, r: 1.1, fill: 'currentColor', stroke: 'none' }];
  const ICONS = {
    dice: [['rect', { x: 4, y: 4, width: 16, height: 16, rx: 4.5 }], dot(9, 9), dot(12, 12), dot(15, 15)],
    pin: [['path', { d: 'M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z' }], ['circle', { cx: 12, cy: 10, r: 2.3 }]],
    plus: [['path', { d: 'M12 5v14M5 12h14' }]],
    check: [['path', { d: 'M5 12.5l4.5 4.5L19 7.5' }]],
  };
  function icon(name) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    for (const [tag, attrs] of ICONS[name]) {
      const el = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      svg.append(el);
    }
    return svg;
  }

  /** data-action 으로 클릭을 구분하는 버튼 */
  function btn(label, action, value, opts = {}) {
    return h('button', {
      type: 'button',
      class: opts.class || null,
      'data-action': action,
      'data-value': value == null ? null : String(value),
      'data-fk': `${action}:${value == null ? '' : value}`,
      'aria-label': opts.aria || null,
      'aria-pressed': opts.pressed == null ? null : String(opts.pressed),
    }, ...(Array.isArray(label) ? label : [label]));
  }

  function seg(options, current, action) {
    return h('div', { class: 'seg', role: 'group' },
      options.map((o) => btn(o.label, action, o.value, { pressed: String(o.value) === String(current) })));
  }

  const activeMenus = () => L.activeMenus(state.custom, state.hidden);
  const allMenus = () => [...MenuData.MENUS, ...state.custom];
  let lookup = new Map();            // 메뉴 이름 → 메뉴 (render 때마다 새로 만듦)
  const catOf = (name) => CAT[(lookup.get(name) || {}).category] || null;

  function dayLabel(key) {
    const now = new Date();
    if (key === L.dayKey(now.getTime())) return '오늘';
    now.setDate(now.getDate() - 1);
    if (key === L.dayKey(now.getTime())) return '어제';
    const [y, m, d] = key.split('-').map(Number);
    return `${m}월 ${d}일 (${['일', '월', '화', '수', '목', '금', '토'][new Date(y, m - 1, d).getDay()]})`;
  }
  const timeLabel = (at) => new Date(at).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });

  function settingSummary(s) {
    const parts = [];
    if (s.diet === 'veg') parts.push(`채식·${L.VEG_LEVELS[s.vegLevel].label}`);
    else if (s.diet === 'diet') parts.push('다이어트');
    else if (s.diet === 'bulk') parts.push('벌크업');
    if (s.dislikes.length) parts.push(`싫어요 ${s.dislikes.length}`);
    if (s.likes.length) parts.push(`좋아요 ${s.likes.length}`);
    if (s.recentDays) parts.push(`최근 ${s.recentDays}일 제외`);
    return parts;
  }

  function pageHead(title, sub) {
    return h('header', { class: 'page-head' }, h('h1', {}, title), sub ? h('p', {}, sub) : null);
  }
  const enterClass = () => (ui.enter ? ' enter' : '');

  // ---------- 추천 탭 ----------
  function viewPick() {
    const eff = effectiveSettings();
    const info = L.buildPool({ settings: eff, categories: state.categories, history: state.history, now: Date.now(), menus: activeMenus() });
    const all = !state.categories.length;
    const summary = settingSummary(eff);
    return h('div', { class: `stack${enterClass()}` },
      h('div', { class: 'brand' }, '아무거나'),
      duoInvite(),
      duoActive(),
      h('section', { class: 'section' },
        h('div', { class: 'section-head' },
          h('h2', { class: 'label' }, '카테고리'),
          h('span', { class: 'hint' }, all ? '여러 개 고를 수 있어요' : `${state.categories.length}개 선택`)),
        h('div', { class: 'chips tight', role: 'group', 'aria-label': '카테고리' },   // 줄바꿈: 14개가 한 화면에 다 보이게
          btn('전체', 'cat', 'all', { class: 'chip', pressed: all }),
          CATEGORIES.map((c) => btn(c.label, 'cat', c.key, { class: 'chip', pressed: state.categories.includes(c.key) })))),
      heroCard(info),
      placesPanel(),
      duoPanel(),
      h('button', { type: 'button', class: 'quiet', 'data-action': 'tab', 'data-value': 'settings', 'data-fk': 'status' },
        h('span', {}, '추천 후보 ', h('b', {}, `${info.pool.length}개`), ` · ${all ? '전체 카테고리' : `${CATEGORIES.length}개 중 ${state.categories.length}개 카테고리`}`, summary.length ? ` · ${summary.join(' · ')}` : ''),
        h('span', { class: 'chev' }, '›')));
  }

  function mapLink(menu, label = '근처 식당 찾기', cls = 'hero-map') {
    const provider = L.MAP_PROVIDERS[state.settings.mapProvider];
    return h('a', {
      class: cls, href: L.mapSearchUrl(state.settings.mapProvider, menu.name),
      target: '_blank', rel: 'noopener noreferrer', 'data-fk': `map:${label}`,
    }, cls === 'hero-map' ? icon('pin') : null, label, h('small', {}, `· ${provider.label}`));
  }

  function distanceLabel(m) {
    if (m == null) return '';
    return m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${m}m`;
  }

  /** 히어로 카드 아래 링크 줄: (서버가 있으면) 앱 안에서 보기 + 지도 앱으로 열기 */
  function findLinks(menu) {
    return h('div', { class: 'hero-links' },
      PLACES_URL ? btn([icon('pin'), '주변 식당 보기'], 'find-near', null, { class: 'hero-map' }) : null,
      mapLink(menu, PLACES_URL ? '지도 앱에서 열기' : '근처 식당 찾기'));
  }

  function placesPanel() {
    const p = ui.places;
    if (!PLACES_URL || p.status === 'idle' || !ui.current) return null;
    let body;
    if (p.status === 'locating') body = h('p', { class: 'hint' }, '내 위치를 확인하는 중이에요…');
    else if (p.status === 'loading') body = h('p', { class: 'hint' }, '주변 식당을 찾는 중이에요…');
    else if (p.status === 'error') {
      body = h('div', { class: 'stack-sm' },
        h('p', { class: 'err', role: 'alert' }, p.error),
        h('div', { class: 'btn-row even' },
          btn('다시 시도', 'find-near', null, { class: 'btn secondary' }),
          mapLink(ui.current, '지도 앱에서 열기', 'btn secondary')));
    } else if (!p.items.length) {
      body = h('div', { class: 'stack-sm' }, h('p', { class: 'hint' }, '반경 1.5km 안에 검색 결과가 없어요.'), mapLink(ui.current, '지도 앱에서 열기', 'btn secondary'));
    } else {
      body = h('div', { class: 'rows' }, p.items.map((it) => h('div', { class: 'row place' },
        h('div', { class: 'main' },
          h('div', { class: 'nm' }, (() => {
            const href = L.placeDetailUrl(state.settings.mapProvider, it);
            return href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, it.name) : it.name;
          })()),
          h('div', { class: 'sub' }, [it.category, it.address].filter(Boolean).join(' · ')),
          it.phone ? h('a', { class: 'sub tel', href: `tel:${it.phone.replace(/[^0-9+]/g, '')}` }, it.phone) : null),
        h('span', { class: 'dist' }, distanceLabel(it.distance)))));
    }
    return h('section', { class: 'places' },
      h('div', { class: 'section-head' },
        h('h2', { class: 'label' }, `주변 식당 · ${p.name}`),
        h('span', { class: 'hint' }, '가까운 순')),
      p.status === 'done' && p.items.length && p.similar ? h('p', { class: 'hint' }, '정확히 같은 메뉴를 파는 곳을 못 찾아서, 비슷한 종류의 가게를 보여 드려요.') : null,
      body,
      h('p', { class: 'footnote' }, `가게 이름을 누르면 ${L.MAP_PROVIDERS[state.settings.mapProvider].label}에서 후기·메뉴판·사진을 볼 수 있어요. 내 위치는 검색할 때만 쓰고 저장하지 않아요.`));
  }

  // ---------- 둘이 정하기 화면 ----------
  const SHARE_TEXT = '내가 싫어하는 재료를 보내요. 이 링크를 열면 우리 둘 다 먹을 수 있는 메뉴만 추천해 줘요!';

  /** 상대 설정을 사람이 읽을 글자로: ['채식(페스코)', '당근', '오이'] */
  function partnerTags(p) {
    return [p.vegLevel ? `채식·${L.VEG_LEVELS[p.vegLevel].label}` : null, ...p.dislikes].filter(Boolean);
  }
  const tagsView = (list, max = 10) => h('div', { class: 'excl-reasons' },
    list.slice(0, max).map((t) => h('span', { class: 'reason' }, t)),
    list.length > max ? h('span', { class: 'reason' }, `외 ${list.length - max}개`) : null);

  /** 링크로 받은 상대 설정을 반영할지 묻는 카드 */
  function duoInvite() {
    if (!ui.invite) return null;
    const tags = partnerTags(ui.invite);
    return h('section', { class: 'card stack-sm', role: 'group', 'aria-label': '둘이 정하기 초대' },
      h('div', { class: 'group-title' }, '같이 정하기 초대가 왔어요'),
      h('p', { class: 'hint' }, '친구가 보낸 조건이에요. 반영하면 두 사람 모두 먹을 수 있는 메뉴만 추천해요.'),
      tagsView(tags),
      h('div', { class: 'btn-row even' },
        btn('무시', 'duo-decline', null, { class: 'btn secondary' }),
        btn('같이 정하기', 'duo-accept', null, { class: 'btn primary' })));
  }

  /** 같이 정하는 중임을 알리고 끝낼 수 있는 줄 */
  function duoActive() {
    if (!ui.partner) return null;
    return h('div', { class: 'notice', role: 'status' }, icon('check'),
      h('span', {}, `같이 정하는 중 · 친구 조건 ${partnerTags(ui.partner).length}개 반영`),
      btn('끝내기', 'duo-end', null, { class: 'text-btn' }));
  }

  /** 내 싫어요를 링크로 보내는 패널 */
  function duoPanel() {
    const open = ui.duoOpen;
    const head = h('button', { type: 'button', class: 'card-btn', 'data-action': 'duo-toggle', 'data-fk': 'duo-toggle', 'aria-expanded': String(open) },
      h('div', {},
        h('div', { class: 's1' }, '둘이 정하기'),
        h('div', { class: 's2' }, '내 싫어요를 보내서 같이 먹을 메뉴 고르기')),
      h('span', { class: 'cta' }, open ? '접기' : '열기'));
    if (!open) return head;

    const mine = state.settings;
    const mineTags = [mine.diet === 'veg' ? `채식·${L.VEG_LEVELS[mine.vegLevel].label}` : null, ...mine.dislikes].filter(Boolean);
    const body = [
      h('p', { class: 'hint' }, '내 조건을 링크로 보내면, 친구가 열었을 때 두 사람 모두 먹을 수 있는 메뉴만 추천해요. 설치 없이 링크만 열면 돼요.'),
    ];
    if (!L.duoShareable(mine)) {
      body.push(h('p', { class: 'hint strong' }, '먼저 설정에서 싫어하는 재료를 골라 주세요.'),
        btn('설정 열기', 'tab', 'settings', { class: 'btn secondary' }));
    } else {
      body.push(h('div', { class: 'group-title' }, '보낼 내 조건'), tagsView(mineTags));
      if (!ui.duoLink) {
        body.push(btn('링크 만들기', 'duo-make', null, { class: 'btn primary' }));
      } else {
        body.push(
          h('input', { class: 'input', type: 'text', readonly: true, value: ui.duoLink, 'aria-label': '둘이 정하기 링크', 'data-input': 'duo-link' }),
          h('div', { class: 'btn-row even' },
            navigator.share ? btn('공유하기', 'duo-share', null, { class: 'btn primary' }) : null,
            btn('링크 복사', 'duo-copy', null, { class: navigator.share ? 'btn secondary' : 'btn primary' })),
          ui.notice ? h('div', { class: 'notice', role: 'status' }, icon('check'), ui.notice) : null);
      }
      body.push(h('p', { class: 'footnote' }, '조건은 링크 뒤쪽에만 담기고 서버에 올라가거나 저장되지 않아요. 링크를 받은 사람은 반영 여부를 직접 고를 수 있어요.'));
    }
    return h('section', { class: 'card stack-sm' }, head, ...body);
  }

  function heroCard(info) {
    if (ui.phase === 'rolling') {
      return h('section', { class: 'hero rolling' },
        h('div', { class: 'hero-top' }, h('span', { class: 'pill', id: 'roll-cat' }, '고르는 중')),
        h('div', { class: 'hero-body' }, h('div', { class: 'hero-name', id: 'roll-name' }, '…')));
    }

    if (ui.phase === 'picked' && ui.current) {
      const m = ui.current;
      const cat = CAT[m.category];
      const liked = m.ingredients.filter((i) => state.settings.likes.includes(i)).length;
      const ingredients = m.ingredients.filter((i) => i !== '매운맛');
      const tags = [
        m.ingredients.includes('매운맛') ? '매운맛' : null,
        m.diet ? '가벼운 편' : null,
        m.bulk ? '든든·고단백' : null,
        liked ? '좋아하는 재료' : null,
      ].filter(Boolean);
      return h('section', { class: `hero${ui.pop ? ' pop' : ''}` },
        h('div', { class: 'hero-top' }, h('span', { class: 'pill' }, cat.label), tags.length ? h('span', { class: 'tags' }, tags.join(' / ')) : null),
        h('div', { class: 'hero-body' },
          h('div', { class: 'hero-name' }, m.name),
          ingredients.length ? h('div', { class: 'hero-ings' }, ingredients.join(' · ')) : null,
          ui.cycled ? h('div', { class: 'hero-note' }, '후보를 한 바퀴 다 봤어요. 처음부터 다시 보여 드려요.') : null),
        h('div', { class: 'hero-actions' },
          h('div', { class: 'btn-row' },
            btn('다른 메뉴', 'reroll', null, { class: 'btn secondary' }),
            btn('이걸로 할래요', 'eat', null, { class: 'btn primary' })),
          findLinks(m)));
    }

    if (ui.phase === 'done' && ui.current) {
      const m = ui.current;
      const cat = CAT[m.category];
      return h('section', { class: 'hero pop' },
        h('div', { class: 'hero-top' }, h('span', { class: 'pill' }, cat.label), h('span', { class: 'tags' }, '기록했어요')),
        h('div', { class: 'hero-body' },
          h('div', { class: 'hero-name' }, m.name),
          h('div', { class: 'hero-sub' }, '맛있게 드세요.')),
        h('div', { class: 'hero-actions' },
          btn('다시 뽑기', 'pick', null, { class: 'btn secondary' }),
          findLinks(m),
          btn('실수로 눌렀어요 · 되돌리기', 'undo', null, { class: 'link' })));
    }

    // idle
    if (!info.pool.length) {
      const reason = L.describeEmpty(info);
      return h('section', { class: 'hero idle' },
        h('div', { class: 'hero-top' }, h('span', { class: 'pill' }, '후보 없음')),
        h('div', { class: 'hero-body' },
          h('div', { class: 'hero-name small' }, reason === 'settings' ? '조건에 맞는 메뉴가 없어요' : '최근에 먹은 메뉴만 남았어요'),
          h('div', { class: 'hero-sub' }, reason === 'settings'
            ? `고른 카테고리의 메뉴가 모두 식단·싫어하는 재료 설정으로 제외됐어요. 다른 카테고리를 고르거나 설정을 바꿔 보세요.${ui.partner ? ' 친구 조건까지 합쳐서 더 줄었을 수 있어요. "끝내기"를 누르면 내 설정만 적용돼요.' : ''}`
            : '최근 먹은 메뉴 제외 기간을 줄이거나 다른 카테고리를 골라 보세요.')),
        h('div', { class: 'hero-actions' }, btn('설정 열기', 'tab', 'settings', { class: 'btn secondary' })));
    }
    return h('section', { class: 'hero idle' },
      h('div', { class: 'hero-top' }, h('span', { class: 'pill' }, '오늘의 메뉴')),
      h('div', { class: 'hero-body' },
        h('h2', { class: 'headline' }, '오늘은', h('br'), '뭐 먹을까요?'),
        h('div', { class: 'hero-sub' }, '카테고리를 고르고 버튼을 눌러 보세요.')),
      h('div', { class: 'hero-actions' }, btn([icon('dice'), '메뉴 뽑기'], 'pick', null, { class: 'btn primary big' })));
  }

  // ---------- 기록 탭 ----------
  function viewHistory() {
    if (!state.history.length) {
      return h('div', { class: `stack${enterClass()}` },
        pageHead('먹은 기록', '추천받아 먹은 메뉴가 여기에 쌓여요'),
        h('div', { class: 'empty' },
          h('b', {}, '아직 기록이 없어요'),
          h('span', {}, '추천 탭에서 "이걸로 할래요"를 누르면 기록돼요.')));
    }
    const top = L.topEaten(state.history, 3).filter((t) => t.count > 1);
    return h('div', { class: `stack${enterClass()}` },
      pageHead('먹은 기록', `지금까지 ${state.history.length}번 기록했어요`),
      top.length
        ? h('section', { class: 'section' },
            h('h2', { class: 'label' }, '자주 먹은 메뉴'),
            h('div', { class: 'top3' }, top.map((t) => h('span', { class: 'chip' }, `${t.name} ${t.count}회`))))
        : null,
      L.groupByDay(state.history).map((g) =>
        h('section', {},
          h('div', { class: 'day' }, dayLabel(g.key)),
          h('div', { class: 'rows' }, g.items.map((it) =>
            h('div', { class: 'row' },
              h('div', { class: 'main' },
                h('div', { class: 'nm' }, it.name),
                h('div', { class: 'sub' }, [(catOf(it.name) || {}).label, timeLabel(it.at)].filter(Boolean).join(' · '))),
              btn('삭제', 'del', `${it.at}|${it.name}`, { class: 'act', aria: `${it.name} 기록 삭제` })))))));
  }

  // ---------- 메뉴 관리 탭 ----------
  const freshForm = () => ({ name: '', category: null, ingredients: [], diet: false, bulk: false, errors: {} });

  function viewMenus() {
    const f = ui.menuFilter;
    const hiddenCount = state.hidden.length;
    const list = f === 'mine' ? state.custom : allMenus().filter((m) => m.category === f);

    const rows = list.map((m) => {
      const off = !m.custom && state.hidden.includes(m.name);
      let action;
      if (m.custom) {
        action = ui.confirm === `del:${m.name}`
          ? btn('정말 삭제', 'do-del-custom', m.name, { class: 'act armed' })
          : btn('삭제', 'ask-del-custom', m.name, { class: 'act danger', aria: `${m.name} 삭제` });
      } else {
        action = off
          ? btn('되돌리기', 'unhide', m.name, { class: 'act', aria: `${m.name} 다시 추천에 넣기` })
          : btn('숨기기', 'hide', m.name, { class: 'act', aria: `${m.name} 추천에서 숨기기` });
      }
      return h('div', { class: `row${off ? ' is-off' : ''}` },
        h('div', { class: 'main' },
          h('div', { class: 'nm' }, m.name, m.custom ? h('span', { class: 'mine' }, '내 메뉴') : null, off ? h('span', { class: 'mine' }, '숨김') : null),
          h('div', { class: 'sub' }, m.ingredients.length ? m.ingredients.join(' · ') : '재료 정보 없음')),
        action);
    });

    return h('div', { class: `stack${enterClass()}` },
      pageHead('메뉴 관리', `기본 ${MenuData.MENUS.length - hiddenCount}개 · 내 메뉴 ${state.custom.length}개${hiddenCount ? ` · 숨김 ${hiddenCount}개` : ''}`),
      ui.notice ? h('div', { class: 'notice' }, icon('check'), ui.notice) : null,
      ui.formOpen ? formCard() : btn([icon('plus'), '내 메뉴 추가'], 'open-form', null, { class: 'btn primary' }),
      h('div', { class: 'scroller', 'data-scroll': 'menufilter', role: 'group', 'aria-label': '메뉴 목록 필터' },
        btn(`내 메뉴 ${state.custom.length}`, 'menu-filter', 'mine', { class: 'chip', pressed: f === 'mine' }),
        CATEGORIES.map((c) => btn(c.label, 'menu-filter', c.key, { class: 'chip', pressed: f === c.key }))),
      rows.length
        ? h('div', { class: 'rows' }, rows)
        : h('div', { class: 'empty' },
            h('b', {}, '아직 만든 메뉴가 없어요'),
            h('span', {}, '"내 메뉴 추가"로 자주 먹는 메뉴를 넣어 보세요.')),
      h('p', { class: 'footnote' }, '기본 메뉴는 "숨기기"로 추천에서 뺄 수 있고, 언제든 "되돌리기"로 다시 넣을 수 있어요. 내가 만든 메뉴는 삭제하면 완전히 사라져요.'));
  }

  function formCard() {
    const f = ui.form;
    const toggleChip = (label, action, value, pressed) => btn(label, action, value, { class: 'chip', pressed });
    return h('section', { class: 'card' },
      h('div', { class: 'section-head' }, h('h2', { class: 'label' }, '내 메뉴 추가')),
      h('div', { class: 'field' },
        h('label', { class: 'field-label', for: 'f-name' }, '메뉴 이름'),
        h('input', {
          id: 'f-name', type: 'text', class: `input${f.errors.name ? ' invalid' : ''}`, 'data-input': 'form-name',
          maxlength: L.NAME_MAX, placeholder: '예: 엄마표 김치전', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'done',
          value: f.name, 'aria-invalid': f.errors.name ? 'true' : 'false',
        }),
        f.errors.name ? h('div', { class: 'err', role: 'alert' }, f.errors.name) : null),
      h('div', { class: 'field' },
        h('div', { class: 'field-label' }, '카테고리'),
        h('div', { class: 'chips tight' }, CATEGORIES.map((c) => toggleChip(c.label, 'form-cat', c.key, f.category === c.key))),
        f.errors.category ? h('div', { class: 'err', role: 'alert' }, f.errors.category) : null),
      h('div', { class: 'field' },
        h('div', { class: 'field-label' }, '들어간 재료', h('small', {}, '선택 · 싫어하는 재료 제외에 쓰여요')),
        INGREDIENT_GROUPS.map((g) => h('div', { class: 'group' },
          h('div', { class: 'group-title' }, g.label),
          h('div', { class: 'chips tight' }, g.items.map((ing) => toggleChip(ing, 'form-ing', ing, f.ingredients.includes(ing))))))),
      h('div', { class: 'field' },
        h('div', { class: 'field-label' }, '특징', h('small', {}, '선택 · 다이어트·벌크업 모드에 쓰여요')),
        h('div', { class: 'chips tight' },
          toggleChip('가벼운 편', 'form-flag', 'diet', f.diet),
          toggleChip('든든·고단백', 'form-flag', 'bulk', f.bulk))),
      f.errors.limit ? h('div', { class: 'err', role: 'alert' }, f.errors.limit) : null,
      h('div', { class: 'form-actions' },
        btn('취소', 'close-form', null, { class: 'btn secondary' }),
        btn('추가하기', 'form-submit', null, { class: 'btn primary' })));
  }

  // ---------- 설정 탭 ----------
  function ingredientChip(ing) {
    const s = state.settings;
    const st = L.preferenceOf(s, ing);          // 'dislike' | 'like' | 'none'
    const active = st === ui.prefTab;
    const other = st !== 'none' && !active;     // 다른 목록에 들어 있는 재료는 흐리게
    const mark = st === 'like' ? '+' : (other ? '–' : null);
    return btn([mark ? h('span', { class: 'mark' }, mark) : null, h('span', { class: 'chip-text' }, ing)], 'ing', ing,
      { class: `chip is-${ui.prefTab}${other ? ' is-other' : ''}`, pressed: active });
  }

  function viewSettings() {
    const s = state.settings;
    const excluded = L.excludedMenus(s, activeMenus());
    const listName = ui.prefTab === 'dislike' ? '싫어요' : '좋아요';
    const listCount = (ui.prefTab === 'dislike' ? s.dislikes : s.likes).length;

    return h('div', { class: `stack${enterClass()}` },
      pageHead('내 취향 설정', '여기서 바꾸면 추천에 바로 반영돼요'),
      ui.notice ? h('div', { class: 'notice', role: 'status' }, icon('check'), ui.notice) : null,

      // 1. 식단 모드
      h('section', { class: 'card group' },
        h('div', { class: 'group-title' }, '식단 모드'),
        seg([{ value: 'none', label: '제한 없음' }, { value: 'veg', label: '채식' }, { value: 'diet', label: '다이어트' }, { value: 'bulk', label: '벌크업' }], s.diet, 'set-diet'),
        h('p', { class: 'hint' }, DIET_DESC[s.diet]),
        s.diet === 'veg' ? seg(Object.entries(L.VEG_LEVELS).map(([value, v]) => ({ value, label: v.label })), s.vegLevel, 'set-veg') : null,
        s.diet === 'veg' ? h('p', { class: 'hint' }, VEG_DESC[s.vegLevel]) : null),

      // 2. 재료 취향 체크리스트
      h('section', { class: 'card group' },
        h('div', { class: 'section-head' },
          h('div', { class: 'group-title' }, '재료 취향'),
          listCount ? btn(`${listName} 전체 해제`, 'clear-pref', null, { class: 'text-btn' }) : null),
        seg([{ value: 'dislike', label: `싫어요 ${s.dislikes.length}` }, { value: 'like', label: `좋아요 ${s.likes.length}` }], ui.prefTab, 'pref-tab'),
        h('p', { class: 'hint' }, ui.prefTab === 'dislike'
          ? '체크한 재료가 들어간 메뉴는 추천에서 빠져요. 다시 누르면 해제돼요.'
          : '체크한 재료가 들어간 메뉴가 더 자주 나와요. 다시 누르면 해제돼요.'),
        INGREDIENT_GROUPS.map((g) =>
          h('div', { class: 'group' },
            h('div', { class: 'group-title' }, g.label),
            h('div', { class: 'chips tight' }, g.items.map(ingredientChip))))),

      // 3. 최근 먹은 메뉴 제외
      h('section', { class: 'card group' },
        h('div', { class: 'group-title' }, '최근 먹은 메뉴 제외'),
        seg(L.RECENT_OPTIONS.map((d) => ({ value: d, label: d ? `${d}일` : '안 함' })), s.recentDays, 'set-recent'),
        h('p', { class: 'hint' }, s.recentDays ? `기록한 메뉴는 ${s.recentDays}일 동안 추천하지 않아요.` : '먹은 메뉴도 바로 다시 추천될 수 있어요.')),

      // 4. 지도 앱
      h('section', { class: 'card group' },
        h('div', { class: 'group-title' }, '근처 식당 찾기'),
        seg(Object.entries(L.MAP_PROVIDERS).map(([value, p]) => ({ value, label: p.label })), s.mapProvider, 'set-map'),
        h('p', { class: 'hint' }, '추천 카드의 "근처 식당 찾기"와 주변 식당 목록의 가게 이름이 이 지도 앱을 열어요. 후기·메뉴판은 네이버지도가 가장 잘 올라와 있어요.')),

      cloudSection(),
      backupSection(),

      // 5. 제외된 메뉴 확인 (여기서 바로 해제 가능)
      h('section', { class: 'group' },
        h('button', { type: 'button', class: 'card-btn', 'data-action': 'toggle-excl', 'data-fk': 'toggle-excl', 'aria-expanded': String(ui.exclOpen) },
          h('div', {},
            h('div', { class: 's1' }, `설정으로 제외된 메뉴 ${excluded.length}개`),
            h('div', { class: 's2' }, '싫어요 재료를 눌러 바로 해제할 수 있어요')),
          h('span', { class: 'cta' }, ui.exclOpen ? '접기' : '보기')),
        ui.exclOpen
          ? h('div', { class: 'card' },
              excluded.length
                ? h('div', { class: 'excl-list' }, excluded.map(({ menu, reasons }) =>
                    h('div', { class: 'excl-item' },
                      h('div', { class: 'excl-name' }, menu.name),
                      h('div', { class: 'excl-reasons' }, reasons.map((r) => r.type === 'dislike'
                        ? btn(`${r.ingredient} 해제`, 'undislike', r.ingredient, { class: 'reason', aria: `${r.ingredient} 싫어요 해제` })
                        : h('span', { class: 'reason' }, r.label))))))
                : h('p', { class: 'hint' }, '제외된 메뉴가 없어요.'))
          : null),

      // 6. 데이터 관리
      h('section', { class: 'group' },
        btn(ui.confirm === 'history' ? '정말 지울까요? 한 번 더 누르면 삭제돼요' : '먹은 기록 모두 지우기',
          ui.confirm === 'history' ? 'do-clear-history' : 'ask-clear-history', null,
          { class: `btn danger-outline${ui.confirm === 'history' ? ' is-armed' : ''}` }),
        btn(ui.confirm === 'reset' ? '정말 초기화할까요? 한 번 더 누르면 실행돼요' : '설정·기록 초기화 (내 메뉴는 그대로)',
          ui.confirm === 'reset' ? 'do-reset' : 'ask-reset', null,
          { class: `btn danger-outline${ui.confirm === 'reset' ? ' is-armed' : ''}` })),

      h('p', { class: 'footnote' },
        '재료와 식단 분류는 메뉴의 대표 재료 기준이라 육수·소스·알레르기 성분까지 정확하지 않아요. 알레르기가 있다면 꼭 식당에 직접 확인해 주세요.',
        storage.persistent ? null : ' 이 환경에서는 저장이 막혀 있어서 창을 닫으면 설정과 기록이 사라져요.'));
  }

  function cloudSection() {
    if (!CLOUD_ON) return null;
    const c = ui.cloud;
    const msgs = [
      c.error ? h('p', { class: 'err', role: 'alert' }, c.error) : null,
      c.info ? h('div', { class: 'notice', role: 'status' }, icon('check'), c.info) : null,
    ];
    if (!auth) {
      return h('section', { class: 'card stack-sm' },
        h('div', { class: 'group-title' }, '계정 · 기기 간 동기화'),
        h('p', { class: 'hint' }, '로그인하면 폰과 컴퓨터에서 같은 설정·기록·내 메뉴를 써요. 로그인하지 않아도 지금처럼 이 기기에서 쓸 수 있어요.'),
        seg([{ label: '로그인', value: 'in' }, { label: '가입', value: 'up' }], c.mode, 'cloud-mode'),
        h('input', {
          class: 'input', type: 'email', value: c.email, placeholder: '이메일', 'aria-label': '이메일', 'data-input': 'cloud-email', 'data-fk': 'cloud-email',
          autocomplete: 'username', inputmode: 'email', autocapitalize: 'none', spellcheck: 'false', maxlength: '254',
        }),
        h('input', {
          class: 'input', type: c.showPw ? 'text' : 'password', value: c.password, placeholder: '비밀번호 (8자 이상)', 'aria-label': '비밀번호', 'data-input': 'cloud-password', 'data-fk': 'cloud-password',
          autocomplete: c.mode === 'up' ? 'new-password' : 'current-password', maxlength: '72',
        }),
        btn(c.showPw ? '비밀번호 숨기기' : '비밀번호 보기', 'cloud-showpw', null, { class: 'text-btn' }),
        btn(c.busy ? '처리 중…' : (c.mode === 'up' ? '가입하고 시작' : '로그인'), 'cloud-submit', null, { class: 'btn primary' }),
        ...msgs,
        h('p', { class: 'footnote' }, '로그인하면 이 기기의 데이터와 클라우드 데이터가 합쳐져요. 이 앱은 비밀번호를 저장하지 않고, 서버에는 암호화되어 저장돼요. 내 데이터는 나만 읽고 쓸 수 있도록 서버에서 막혀 있어요.'));
    }
    const last = auth.lastSyncAt
      ? `마지막 동기화 ${new Date(auth.lastSyncAt).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })}`
      : '아직 동기화 전이에요';
    return h('section', { class: 'card stack-sm' },
      h('div', { class: 'group-title' }, '계정 · 기기 간 동기화'),
      h('p', { class: 'hint strong' }, `${auth.session.user.email || '로그인됨'} 로 로그인됨`),
      h('p', { class: 'hint', role: 'status' }, c.syncing ? '동기화 중…' : last),
      h('div', { class: 'btn-row even' },
        btn('지금 동기화', 'cloud-sync', null, { class: 'btn secondary' }),
        btn('로그아웃', 'cloud-signout', null, { class: 'btn secondary' })),
      ...msgs,
      btn(ui.confirm === 'cloud-delete' ? '정말 지울까요? 한 번 더 누르면 삭제돼요' : '클라우드에 저장된 내 데이터 지우기',
        ui.confirm === 'cloud-delete' ? 'do-cloud-delete' : 'ask-cloud-delete', null,
        { class: `btn danger-outline${ui.confirm === 'cloud-delete' ? ' is-armed' : ''}` }),
      h('p', { class: 'footnote' }, '설정·먹은 기록·내 메뉴·숨긴 메뉴가 동기화돼요. 카테고리 선택과 "둘이 정하기" 정보는 이 기기에만 있어요. 같은 항목을 두 기기에서 따로 바꾸면 나중에 바꾼 쪽이 적용돼요.'));
  }

  // ---------- 백업 (내보내기 / 가져오기) ----------
  const backupText = () => L.buildBackup({
    settings: state.settings, history: state.history, skips: state.skips,
    categories: state.categories, custom: state.custom, hidden: state.hidden,
  });

  function backupSection() {
    const b = ui.backup;
    const panel = [];
    if (b === 'export') {
      panel.push(
        h('p', { class: 'hint' }, '아래 내용이 내 설정·기록·내 메뉴의 전부예요. 파일로 저장하거나 복사해서 메모 앱에 보관하세요.'),
        h('textarea', { class: 'input area', readonly: true, rows: 6, 'aria-label': '백업 내용', spellcheck: 'false' }, backupText()),
        h('div', { class: 'btn-row even' },
          btn('파일로 저장', 'backup-save', null, { class: 'btn secondary' }),
          btn('복사', 'backup-copy', null, { class: 'btn secondary' })));
    } else if (b === 'import') {
      if (ui.importPending) {
        const sm = ui.importPending.summary;
        panel.push(
          h('p', { class: 'hint strong' }, `기록 ${sm.history}개 · 내 메뉴 ${sm.custom}개 · 숨긴 메뉴 ${sm.hidden}개를 불러와요. 지금 저장된 설정·기록·내 메뉴는 모두 이 백업으로 바뀌어요.`),
          h('div', { class: 'btn-row even' },
            btn('취소', 'import-cancel', null, { class: 'btn secondary' }),
            btn('덮어쓰기', 'import-apply', null, { class: 'btn primary' })));
      } else {
        panel.push(
          h('p', { class: 'hint' }, '내보내기로 저장한 파일을 고르거나, 복사해 둔 내용을 붙여 넣어 주세요.'),
          h('label', { class: 'btn secondary file-btn' }, '파일 선택',
            h('input', { type: 'file', accept: '.json,application/json', class: 'sr-only', 'data-input': 'import-file', 'aria-label': '백업 파일 선택' })),
          h('textarea', {
            class: `input area${ui.importError ? ' invalid' : ''}`, rows: 5, 'data-input': 'import-text', placeholder: '여기에 붙여 넣기',
            spellcheck: 'false', 'aria-label': '백업 내용 붙여 넣기',
          }, ui.importText),
          ui.importError ? h('div', { class: 'err', role: 'alert' }, ui.importError) : null,
          btn('가져오기', 'import-check', null, { class: 'btn primary' }));
      }
    }
    return h('section', { class: 'card group' },
      h('div', { class: 'group-title' }, '데이터 백업'),
      h('p', { class: 'hint' }, '저장은 이 브라우저 안에만 돼요. 기기를 바꾸거나 브라우저 데이터를 지우면 사라지니, 가끔 백업해 두세요.'),
      h('div', { class: 'btn-row even' },
        btn('내보내기', 'backup-open', 'export', { class: 'btn secondary', pressed: b === 'export' }),
        btn('가져오기', 'backup-open', 'import', { class: 'btn secondary', pressed: b === 'import' })),
      panel);
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* 아래 방법으로 재시도 */ }
    try {
      const ta = view.querySelector('textarea[readonly], input[readonly]');
      if (!ta) return false;
      ta.focus(); ta.select();
      return document.execCommand('copy');
    } catch (e) { return false; }
  }

  function saveFile(text) {
    const d = new Date();
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = `menu-picker-backup-${stamp}.json`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------- 주변 식당 (서버 프록시 호출) ----------
  function findNear() {
    if (!PLACES_URL || !ui.current) return;
    const token = ++placesToken;
    const name = ui.current.name;
    const fail = (msg) => { if (token === placesToken) { ui.places = { status: 'error', items: [], error: msg, name }; render(); } };
    ui.places = { status: 'locating', items: [], error: '', name };
    render();
    if (!navigator.geolocation) return fail('이 브라우저는 위치 기능을 지원하지 않아요. 지도 앱에서 열어 주세요.');

    navigator.geolocation.getCurrentPosition(async (pos) => {
      if (token !== placesToken) return;
      ui.places = { status: 'loading', items: [], error: '', name };
      render();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      try {
        // 결과가 0건이면 덜 구체적인 검색어로 차례로 넓혀서 다시 찾는다 (L.placeQueries 참고)
        let items = [];
        let exact = true;
        for (const cand of L.placeQueries(ui.current)) {
          const q = new URLSearchParams({
            query: cand.query,
            x: String(pos.coords.longitude), y: String(pos.coords.latitude), radius: '1500', size: '15', sort: 'accuracy',
          });
          const res = await fetch(`${PLACES_URL}?${q}`, { signal: ctrl.signal });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) return fail((data && data.error) || '식당 검색에 실패했어요. 잠시 후 다시 시도해 주세요.');
          // 서버에서 '연관도순'으로 받아(엉뚱한 가게 제외) 가까운 순으로 보여 준다
          items = L.sortPlacesByDistance(Array.isArray(data.places) ? data.places.filter((p) => p && typeof p.name === 'string') : []).slice(0, 10);
          exact = cand.exact;
          if (items.length) break;
        }
        if (token !== placesToken) return;
        ui.places = { status: 'done', items, error: '', name, similar: !exact };
        render();
      } catch (e) {
        fail('서버에 연결하지 못했어요. 인터넷 연결을 확인하거나 지도 앱에서 열어 주세요.');
      } finally { clearTimeout(timer); }
    }, (err) => {
      fail(err && err.code === 1
        ? '위치 권한이 꺼져 있어요. 브라우저 설정에서 위치를 허용하거나 지도 앱에서 열어 주세요.'
        : '내 위치를 확인하지 못했어요. 잠시 후 다시 시도하거나 지도 앱에서 열어 주세요.');
    }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 });
  }

  // ---------- 그리기 ----------
  const view = document.getElementById('view');
  function render() {
    lookup = new Map(allMenus().map((m) => [m.name, m]));

    // 다시 그려도 가로 스크롤 위치와 키보드 포커스가 유지되게
    const active = document.activeElement;
    const focusKey = active && view.contains(active) ? active.dataset.fk : null;
    const scrolls = {};
    view.querySelectorAll('[data-scroll]').forEach((el) => { scrolls[el.dataset.scroll] = el.scrollLeft; });

    view.replaceChildren(ui.tab === 'pick' ? viewPick() : ui.tab === 'history' ? viewHistory() : ui.tab === 'menus' ? viewMenus() : viewSettings());
    ui.enter = false;

    view.querySelectorAll('[data-scroll]').forEach((el) => { if (scrolls[el.dataset.scroll] != null) el.scrollLeft = scrolls[el.dataset.scroll]; });
    document.querySelectorAll('.tab').forEach((t) => {
      if (t.dataset.value === ui.tab) t.setAttribute('aria-current', 'page');
      else t.removeAttribute('aria-current');
    });
    if (focusKey) {
      const next = Array.from(view.querySelectorAll('[data-fk]')).find((el) => el.dataset.fk === focusKey);
      if (next) next.focus({ preventScroll: true });
    }
  }

  // ---------- 뽑기 ----------
  function stopRoll() {
    if (ui.rollTimer) { clearInterval(ui.rollTimer); ui.rollTimer = null; }
  }

  function resetPick() {
    stopRoll();
    ui.phase = 'idle';
    ui.current = null;
    ui.avoid = [];
    ui.cycled = false;
    ui.lastEaten = null;
    placesToken++;
    ui.places = { status: 'idle', items: [], error: '', name: '' };
  }

  function finishPick(res) {
    ui.current = res.menu;
    ui.cycled = res.cycled;
    ui.phase = 'picked';
    ui.pop = true;
    render();
    ui.pop = false;
    document.getElementById('live').textContent = `추천 메뉴: ${res.menu.name}`;
  }

  function roll() {
    stopRoll();
    const res = L.recommend({
      settings: effectiveSettings(), categories: state.categories, history: state.history,
      skips: state.skips, avoid: ui.avoid, now: Date.now(), menus: activeMenus(),
    });
    if (!res.menu) { resetPick(); render(); return; }
    if (reducedMotion || res.pool.length < 2) { finishPick(res); return; }

    // 이름이 빠르게 바뀌는 연출 (결과는 이미 정해져 있음)
    ui.phase = 'rolling';
    render();
    let ticks = 0;
    ui.rollTimer = setInterval(() => {
      const shown = res.pool[Math.floor(Math.random() * res.pool.length)];
      const name = document.getElementById('roll-name');
      const catEl = document.getElementById('roll-cat');
      if (name) name.textContent = shown.name;
      if (catEl) catEl.textContent = CAT[shown.category].label;
      if (++ticks >= 9) { stopRoll(); finishPick(res); }
    }, 70);
  }

  // ---------- 클릭 처리 ----------
  const actions = {
    tab(v) { ui.tab = v; ui.enter = true; ui.notice = null; window.scrollTo(0, 0); },

    // ----- 로그인 · 동기화 -----
    'cloud-mode'(v) { ui.cloud.mode = v === 'up' ? 'up' : 'in'; ui.cloud.error = ''; ui.cloud.info = ''; },
    'cloud-showpw'() { ui.cloud.showPw = !ui.cloud.showPw; },
    'cloud-submit'() { cloudSubmit(); return 'skip-render'; },
    'cloud-sync'() { ui.cloud.info = ''; runSync(); return 'skip-render'; },
    'cloud-signout'() { cloudSignOut(); return 'skip-render'; },
    'ask-cloud-delete'() { ui.confirm = 'cloud-delete'; },
    'do-cloud-delete'() { cloudDelete(); return 'skip-render'; },

    // ----- 둘이 정하기 -----
    'duo-toggle'() { ui.duoOpen = !ui.duoOpen; ui.notice = null; },
    'duo-make'() {
      const hash = L.buildDuoHash(state.settings);
      ui.duoLink = hash ? `${location.origin}${location.pathname}${hash}` : '';
      ui.notice = null;
    },
    'duo-share'() {
      if (!ui.duoLink || !navigator.share) return 'skip-render';
      navigator.share({ title: '아무거나', text: SHARE_TEXT, url: ui.duoLink }).catch(() => { /* 공유 창을 닫은 경우 */ });
      return 'skip-render';
    },
    'duo-copy'() {
      copyText(ui.duoLink).then((ok) => {
        ui.notice = ok ? '링크를 복사했어요. 메신저에 붙여 넣어 보내세요.' : '복사가 막혀 있어요. 위 링크를 길게 눌러 직접 복사해 주세요.';
        render();
      });
      return 'skip-render';
    },
    'duo-accept'() { ui.partner = ui.invite; ui.invite = null; saveDuo(); resetPick(); },
    'duo-decline'() { ui.invite = null; },
    'duo-end'() { ui.partner = null; saveDuo(); resetPick(); },

    cat(v) {
      if (v === 'all') state.categories = [];
      else {
        const has = state.categories.includes(v);
        state.categories = has ? state.categories.filter((k) => k !== v) : [...state.categories, v];
        if (state.categories.length === CATEGORIES.length) state.categories = [];
      }
      resetPick(); save();
    },

    pick() {
      ui.avoid = ui.phase === 'done' && ui.current ? [ui.current.name] : [];
      ui.lastEaten = null;
      roll();
      return 'skip-render';
    },
    reroll() {
      if (ui.current) {
        state.skips[ui.current.name] = (state.skips[ui.current.name] || 0) + 1;
        ui.avoid.push(ui.current.name);
        save();
      }
      roll();
      return 'skip-render';
    },
    eat() {
      if (!ui.current) return;
      const entry = { name: ui.current.name, at: Date.now() };
      state.history.push(entry);
      if (state.history.length > HISTORY_LIMIT) state.history.splice(0, state.history.length - HISTORY_LIMIT);
      ui.lastEaten = entry;
      ui.phase = 'done';
      save();
    },
    undo() {
      const i = state.history.indexOf(ui.lastEaten);
      if (i >= 0) state.history.splice(i, 1);
      ui.lastEaten = null;
      ui.phase = 'picked';
      save();
    },
    del(v) {
      const cut = v.indexOf('|');
      const at = Number(v.slice(0, cut));
      const name = v.slice(cut + 1);
      const i = state.history.findIndex((h) => h.at === at && h.name === name);
      if (i >= 0) state.history.splice(i, 1);
      save();
    },

    // --- 메뉴 관리 ---
    'menu-filter'(v) { ui.menuFilter = v; },
    hide(v) { if (!state.hidden.includes(v)) state.hidden.push(v); resetPick(); save(); },
    unhide(v) { state.hidden = state.hidden.filter((n) => n !== v); resetPick(); save(); },
    'ask-del-custom'(v) { ui.confirm = `del:${v}`; },
    'do-del-custom'(v) {
      state.custom = state.custom.filter((m) => m.name !== v);
      if (!state.custom.length && ui.menuFilter === 'mine') ui.menuFilter = 'korean';
      ui.confirm = null; resetPick(); save();
    },
    'open-form'() {
      ui.formOpen = true; ui.form = freshForm(); ui.notice = null;
      render();
      const input = view.querySelector('[data-input="form-name"]');
      if (input) input.focus();
      return 'skip-render';
    },
    'close-form'() { ui.formOpen = false; ui.form = null; },
    'form-cat'(v) { ui.form.category = v; ui.form.errors.category = null; },
    'form-ing'(v) {
      const list = ui.form.ingredients;
      ui.form.ingredients = list.includes(v) ? list.filter((i) => i !== v) : [...list, v];
    },
    'form-flag'(v) { ui.form[v] = !ui.form[v]; },
    'form-submit'() {
      const input = view.querySelector('[data-input="form-name"]');
      if (input) ui.form.name = input.value;
      const result = L.validateCustomMenu(ui.form, allMenus().map((m) => m.name), state.custom.length);
      if (!result.ok) {
        ui.form.errors = result.errors;
        render();
        const bad = view.querySelector('.input.invalid');
        if (bad) bad.focus();
        return 'skip-render';
      }
      state.custom.push(result.menu);
      ui.notice = `${result.menu.name} 추가 완료! 바로 추천에 나와요.`;
      ui.menuFilter = 'mine';
      ui.formOpen = false; ui.form = null;
      resetPick(); save();
    },

    // --- 설정 ---
    'set-diet'(v) { state.settings = { ...state.settings, diet: v }; resetPick(); save(); },
    'set-veg'(v) { state.settings = { ...state.settings, vegLevel: v }; resetPick(); save(); },
    'set-recent'(v) { state.settings = { ...state.settings, recentDays: Number(v) }; resetPick(); save(); },
    'set-map'(v) { state.settings = L.normalizeSettings({ ...state.settings, mapProvider: v }); save(); },
    'pref-tab'(v) { ui.prefTab = v; },
    ing(v) {
      const next = L.preferenceOf(state.settings, v) === ui.prefTab ? 'none' : ui.prefTab;
      state.settings = L.setPreference(state.settings, v, next);
      resetPick(); save();
    },
    'clear-pref'() {
      state.settings = { ...state.settings, [ui.prefTab === 'dislike' ? 'dislikes' : 'likes']: [] };
      resetPick(); save();
    },
    undislike(v) { state.settings = L.setPreference(state.settings, v, 'none'); resetPick(); save(); },
    'toggle-excl'() { ui.exclOpen = !ui.exclOpen; },

    // --- 주변 식당 ---
    'find-near'() { findNear(); return 'skip-render'; },

    // --- 백업 ---
    'backup-open'(v) {
      ui.backup = ui.backup === v ? null : v;
      ui.importText = ''; ui.importError = null; ui.importPending = null; ui.notice = null;
    },
    'backup-save'() {
      try { saveFile(backupText()); ui.notice = '저장 요청을 보냈어요. 다운로드 폴더를 확인해 주세요.'; }
      catch (e) { ui.notice = '파일 저장이 막혀 있어요. "복사"로 내용을 보관해 주세요.'; }
    },
    'backup-copy'() {
      copyText(backupText()).then((ok) => { ui.notice = ok ? '복사했어요. 메모 앱 등에 붙여 넣어 보관하세요.' : '복사가 막혀 있어요. 위 내용을 직접 선택해서 복사해 주세요.'; render(); });
      return 'skip-render';
    },
    'import-check'() {
      const ta = view.querySelector('[data-input="import-text"]');
      if (ta) ui.importText = ta.value;
      const r = L.parseBackup(ui.importText);
      if (!r.ok) { ui.importError = r.error; ui.importPending = null; return; }
      ui.importError = null; ui.importPending = r;
    },
    'import-cancel'() { ui.importPending = null; },
    'import-apply'() {
      if (!ui.importPending) return;
      Object.assign(state, ui.importPending.data);
      ui.importPending = null; ui.importText = ''; ui.backup = null; ui.confirm = null;
      ui.menuFilter = state.custom.length ? 'mine' : 'korean';
      ui.notice = '백업을 불러왔어요.';
      resetPick(); save();
    },

    // 두 번 눌러야 실행되는 위험한 동작
    'ask-clear-history'() { ui.confirm = 'history'; },
    'ask-reset'() { ui.confirm = 'reset'; },
    'do-clear-history'() { state.history = []; ui.confirm = null; resetPick(); save(); },
    'do-reset'() {
      state.settings = L.normalizeSettings({});
      state.history = []; state.skips = {}; state.categories = [];
      ui.confirm = null; resetPick(); save();
    },
  };

  const app = document.getElementById('app');
  app.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) {
      if (ui.confirm) { ui.confirm = null; render(); }
      return;
    }
    const action = el.dataset.action;
    const handler = actions[action];
    if (!handler) return;
    if (ui.phase === 'rolling' && ['pick', 'reroll', 'eat'].includes(action)) return; // 뽑는 중에는 무시
    if (!action.startsWith('ask-') && !action.startsWith('do-')) ui.confirm = null;

    const result = handler(el.dataset.value);
    if (result !== 'skip-render') render();
  });

  // 메뉴 이름 입력칸: 글자를 칠 때마다 상태에만 저장 (다시 그리지 않아서 커서·키보드가 유지됨)
  app.addEventListener('input', (e) => {
    if (e.target.matches('[data-input="form-name"]') && ui.form) ui.form.name = e.target.value;
    if (e.target.matches('[data-input="import-text"]')) ui.importText = e.target.value;
    if (e.target.matches('[data-input="cloud-email"]')) ui.cloud.email = e.target.value;
    if (e.target.matches('[data-input="cloud-password"]')) ui.cloud.password = e.target.value;
  });
  // 백업 파일 선택: 파일 내용을 읽어서 붙여 넣기 칸에 채움 (너무 큰 파일은 읽지 않음)
  app.addEventListener('change', (e) => {
    if (!e.target.matches('[data-input="import-file"]')) return;
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (file.size > 1024 * 1024) { ui.importError = '파일이 너무 커요. 이 앱에서 내보낸 백업 파일이 맞는지 확인해 주세요.'; render(); return; }
    const reader = new FileReader();
    reader.onload = () => { ui.importText = String(reader.result || ''); ui.importError = null; render(); };
    reader.onerror = () => { ui.importError = '파일을 읽지 못했어요.'; render(); };
    reader.readAsText(file);
  });
  app.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('[data-input="cloud-email"], [data-input="cloud-password"]')) {
      e.preventDefault();
      cloudSubmit();
      return;
    }
    if (e.key === 'Enter' && e.target.matches('[data-input="form-name"]')) {
      e.preventDefault();
      if (actions['form-submit']() !== 'skip-render') render();
    }
  });

  if (CLOUD_ON && auth) runSync();
  readInvite();
  window.addEventListener('hashchange', () => { if (readInvite()) render(); });
  render();

  // ---------- 홈 화면에 추가(PWA): 서비스워커 등록 ----------
  // 인터넷 주소(https)나 localhost에서만 동작. 파일로 직접 열었을 때나 막힌 환경에서는 조용히 건너뜀.
  try {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
    }
  } catch (e) { /* 지원하지 않는 환경 */ }
})();
