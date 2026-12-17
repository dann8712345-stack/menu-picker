/*
 * logic.js — 화면(DOM)과 상관없는 '순수 함수' 모음.
 * 입력이 같으면 결과가 같아서 테스트하기 쉽습니다. (tests/logic.test.js 참고)
 *
 * 설정(settings) 모양:
 *   diet:       'none' | 'veg' | 'diet' | 'bulk'   식단 모드
 *   vegLevel:   'vegan' | 'ovolacto' | 'pesco'     채식 단계 (diet === 'veg' 일 때만 사용)
 *   dislikes:   ['당근', ...]                       싫어하는 재료 → 해당 메뉴는 추천에서 제외
 *   likes:      ['치즈·유제품', ...]                좋아하는 재료 → 해당 메뉴가 더 자주 나옴
 *   recentDays: 0 | 1 | 3 | 7                       최근 먹은 메뉴를 며칠 동안 제외할지
 *   mapProvider:'naver' | 'kakao' | 'google'        '근처 식당 찾기'를 열 지도 앱
 *
 * 내 메뉴(custom): 사용자가 직접 추가한 메뉴. 모양은 data.js의 메뉴와 같고 custom: true 가 붙음.
 * 숨긴 메뉴(hidden): 기본 메뉴 중 사용자가 '숨기기'한 메뉴 이름들. (기본 데이터는 지우지 않고 가려만 둠)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./data.js'));
  else root.MenuLogic = factory(root.MenuData);
})(globalThis, function (Data) {
  'use strict';

  const DAY_MS = 24 * 60 * 60 * 1000;
  const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);   // 'constructor' 같은 상속 이름이 통과하지 않게
  const DIETS = ['none', 'veg', 'diet', 'bulk'];
  const RECENT_OPTIONS = [0, 1, 3, 7];

  const groupItems = (key) => Data.INGREDIENT_GROUPS.find((g) => g.key === key).items;
  const ALL_INGREDIENTS = Data.INGREDIENT_GROUPS.flatMap((g) => g.items);
  const MEAT = groupItems('meat');
  const SEAFOOD = groupItems('seafood');

  // 채식 단계별로 '먹지 않는 재료'
  const VEG_LEVELS = {
    vegan:    { label: '비건',   banned: [...MEAT, ...SEAFOOD, '계란', '치즈·유제품'] },
    ovolacto: { label: '락토오보', banned: [...MEAT, ...SEAFOOD] },
    pesco:    { label: '페스코',  banned: [...MEAT] },
  };

  // 지도 앱 검색 주소. API 키가 필요 없는 공개 검색 링크만 사용합니다. (근처 기준은 지도 앱이 현재 위치로 잡아 줌)
  const MAP_PROVIDERS = {
    naver:  { label: '네이버지도', url: (q) => `https://map.naver.com/p/search/${q}` },
    kakao:  { label: '카카오맵',   url: (q) => `https://map.kakao.com/link/search/${q}` },
    google: { label: '구글지도',   url: (q) => `https://www.google.com/maps/search/?api=1&query=${q}` },
  };

  const NAME_MAX = 20;
  const CUSTOM_MAX = 200;

  const DEFAULT_SETTINGS = Object.freeze({
    diet: 'none',
    vegLevel: 'ovolacto',
    dislikes: [],
    likes: [],
    recentDays: 3,
    mapProvider: 'naver',
  });

  /** 저장돼 있던 값이 깨져 있거나 예전 버전이어도 안전하게 쓸 수 있게 정리 */
  function normalizeSettings(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const known = new Set(ALL_INGREDIENTS);
    const clean = (arr) => (Array.isArray(arr) ? [...new Set(arr.filter((x) => known.has(x)))] : []);
    const dislikes = clean(r.dislikes);
    const likes = clean(r.likes).filter((x) => !dislikes.includes(x));
    return {
      diet: DIETS.includes(r.diet) ? r.diet : DEFAULT_SETTINGS.diet,
      vegLevel: has(VEG_LEVELS, r.vegLevel) ? r.vegLevel : DEFAULT_SETTINGS.vegLevel,
      dislikes,
      likes,
      recentDays: RECENT_OPTIONS.includes(r.recentDays) ? r.recentDays : DEFAULT_SETTINGS.recentDays,
      mapProvider: has(MAP_PROVIDERS, r.mapProvider) ? r.mapProvider : DEFAULT_SETTINGS.mapProvider,
    };
  }

  // ---------- 내 메뉴 / 숨긴 메뉴 ----------
  const normalizeName = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  /** 이름이 같은지 비교할 때는 공백·대소문자를 무시 ('김치 찌개' = '김치찌개') */
  const nameKey = (s) => normalizeName(s).replace(/\s/g, '').toLowerCase();

  /**
   * 사용자가 입력한 새 메뉴를 검사하고 저장 가능한 모양으로 정리.
   * input: { name, category, ingredients, diet, bulk },  existingNames: 이미 있는 모든 메뉴 이름(숨긴 것 포함)
   * 돌려주는 값: { ok: true, menu } 또는 { ok: false, errors: { name?, category?, limit? } }
   */
  function validateCustomMenu(input, existingNames, customCount = 0) {
    const errors = {};
    const src = input && typeof input === 'object' ? input : {};
    const name = normalizeName(src.name);
    if (!name) errors.name = '메뉴 이름을 입력해 주세요.';
    else if (name.length > NAME_MAX) errors.name = `이름은 ${NAME_MAX}자 이하로 적어 주세요.`;
    else if (/[\u0000-\u001f<>]/.test(name)) errors.name = '사용할 수 없는 문자가 들어 있어요.';
    else if (existingNames.some((n) => nameKey(n) === nameKey(name))) errors.name = '이미 있는 메뉴예요.';

    if (!Data.CATEGORIES.some((c) => c.key === src.category)) errors.category = '카테고리를 골라 주세요.';
    if (customCount >= CUSTOM_MAX) errors.limit = `내 메뉴는 최대 ${CUSTOM_MAX}개까지 만들 수 있어요.`;
    if (Object.keys(errors).length) return { ok: false, errors };

    const known = new Set(ALL_INGREDIENTS);
    const ingredients = Array.isArray(src.ingredients) ? [...new Set(src.ingredients.filter((i) => known.has(i)))] : [];
    return { ok: true, menu: { name, category: src.category, ingredients, diet: !!src.diet, bulk: !!src.bulk, custom: true } };
  }

  /** 저장돼 있던 '내 메뉴' 목록을 안전하게 복구: 형식이 틀린 항목·중복·기본 메뉴와 겹치는 이름은 버림 */
  function normalizeCustomMenus(raw) {
    if (!Array.isArray(raw)) return [];
    const taken = Data.MENUS.map((m) => m.name);
    const out = [];
    for (const item of raw) {
      const r = validateCustomMenu(item, [...taken, ...out.map((m) => m.name)], out.length);
      if (r.ok) out.push(r.menu);
      if (out.length >= CUSTOM_MAX) break;
    }
    return out;
  }

  /** 숨긴 메뉴 이름 목록 복구: 지금 기본 메뉴에 있는 이름만 남김 */
  function normalizeHidden(raw) {
    if (!Array.isArray(raw)) return [];
    const builtin = new Set(Data.MENUS.map((m) => m.name));
    return [...new Set(raw.filter((n) => typeof n === 'string' && builtin.has(n)))];
  }

  /** 추천에 쓸 메뉴 = (기본 메뉴 − 숨긴 메뉴) + 내 메뉴 */
  function activeMenus(custom = [], hidden = []) {
    return [...Data.MENUS.filter((m) => !hidden.includes(m.name)), ...custom];
  }

  /** 메뉴 이름으로 '근처 식당 찾기' 지도 검색 주소를 만든다 (이름을 주소에 안전하게 넣기 위해 인코딩) */
  function mapSearchUrl(provider, menuName) {
    const p = (has(MAP_PROVIDERS, provider) && MAP_PROVIDERS[provider]) || MAP_PROVIDERS.naver;
    const keyword = `${normalizeName(String(menuName).replace(/[&·]/g, ' '))} 맛집`;
    return p.url(encodeURIComponent(keyword));
  }

  /**
   * 가게 한 곳의 상세(후기·메뉴판·사진) 보기 주소.
   * 장소 검색은 카카오로 하지만, 후기와 메뉴가 잘 올라와 있는 곳은 네이버라서 기본은 '가게 이름 + 동네'를 네이버지도에서 검색합니다.
   * (카카오를 고른 사람에게는 카카오맵 장소 페이지, 없으면 카카오 검색)
   */
  function placeDetailUrl(provider, place) {
    const name = normalizeName(String((place && place.name) || '')).slice(0, 60);
    if (!name) return '';
    const kakaoPage = place && typeof place.url === 'string' && /^https:\/\/place\.map\.kakao\.com\//.test(place.url) ? place.url : '';
    if (provider === 'kakao' && kakaoPage) return kakaoPage;
    const p = (has(MAP_PROVIDERS, provider) && MAP_PROVIDERS[provider]) || MAP_PROVIDERS.naver;
    // 같은 이름의 다른 지점과 헷갈리지 않게 주소 앞부분(시·구·도로명)을 함께 검색
    const area = String((place && place.address) || '').split(/\s+/).slice(0, 3).join(' ');
    return p.url(encodeURIComponent(normalizeName(`${name} ${area}`)));
  }

  function preferenceOf(settings, ingredient) {
    if (settings.dislikes.includes(ingredient)) return 'dislike';
    if (settings.likes.includes(ingredient)) return 'like';
    return 'none';
  }

  /** 재료 하나의 상태를 'dislike' | 'like' | 'none' 으로 바꾼 새 설정을 돌려줌 (싫어요와 좋아요는 동시에 못 가짐) */
  function setPreference(settings, ingredient, state) {
    const dislikes = settings.dislikes.filter((x) => x !== ingredient);
    const likes = settings.likes.filter((x) => x !== ingredient);
    if (state === 'dislike') dislikes.push(ingredient);
    if (state === 'like') likes.push(ingredient);
    return { ...settings, dislikes, likes };
  }

  /** 이 메뉴가 '내 설정' 때문에 제외되는 이유 목록. 비어 있으면 추천 후보가 될 수 있음 */
  function exclusionReasons(menu, settings) {
    const reasons = [];
    for (const ing of menu.ingredients) {
      if (settings.dislikes.includes(ing)) reasons.push({ type: 'dislike', ingredient: ing });
    }
    if (settings.diet === 'veg') {
      const level = VEG_LEVELS[settings.vegLevel];
      if (menu.ingredients.some((i) => level.banned.includes(i))) {
        reasons.push({ type: 'diet', label: `채식 · ${level.label}` });
      }
    } else if (settings.diet === 'diet' && !menu.diet) {
      reasons.push({ type: 'diet', label: '다이어트 모드' });
    } else if (settings.diet === 'bulk' && !menu.bulk) {
      reasons.push({ type: 'diet', label: '벌크업 모드' });
    }
    return reasons;
  }

  /** 설정 때문에 제외되는 모든 메뉴 (설정 화면에서 '다시 뜨게' 하려고 보여주는 용도) */
  function excludedMenus(settings, menus = Data.MENUS) {
    return menus.map((menu) => ({ menu, reasons: exclusionReasons(menu, settings) })).filter((x) => x.reasons.length);
  }

  function recentNames(history, recentDays, now) {
    if (!recentDays) return new Set();
    const cutoff = now - recentDays * DAY_MS;
    return new Set(history.filter((h) => h.at >= cutoff).map((h) => h.name));
  }

  function countBy(history) {
    const counts = {};
    for (const h of history) counts[h.name] = (counts[h.name] || 0) + 1;
    return counts;
  }

  /** 카테고리·설정·최근 기록을 모두 적용한 '추천 후보' 계산 */
  function buildPool({ settings, categories, history, now, menus = Data.MENUS }) {
    const inCategory = menus.filter((m) => !categories.length || categories.includes(m.category));
    const allowed = inCategory.filter((m) => exclusionReasons(m, settings).length === 0);
    const recent = recentNames(history, settings.recentDays, now);
    const pool = allowed.filter((m) => !recent.has(m.name));
    return {
      pool,
      inCategory: inCategory.length,
      excludedBySettings: inCategory.length - allowed.length,
      excludedRecent: allowed.length - pool.length,
    };
  }

  /**
   * 뽑힐 확률(가중치).
   *  - 좋아하는 재료가 들어 있으면 최대 4배까지 (재료 1개당 +1, 최대 3개)
   *  - '다른 메뉴'로 넘긴 횟수가 많을수록 줄어듦
   *  - 자주 먹은 메뉴는 아주 조금 늘어남 (최대 1.5배)
   */
  function weightOf(menu, settings, { skips = {}, eaten = {} } = {}) {
    const liked = menu.ingredients.filter((i) => settings.likes.includes(i)).length;
    let w = 1 + Math.min(liked, 3);
    w /= 1 + 0.5 * (skips[menu.name] || 0);
    w *= 1 + 0.1 * Math.min(eaten[menu.name] || 0, 5);
    return w;
  }

  /** 가중치 룰렛 뽑기. rng는 0 이상 1 미만 난수 함수 (테스트에서 고정값을 넣을 수 있게 분리) */
  function pickWeighted(items, weights, rng) {
    const total = weights.reduce((a, b) => a + b, 0);
    let r = rng() * total;
    for (let i = 0; i < items.length; i++) {
      r -= weights[i];
      if (r < 0) return items[i];
    }
    return items[items.length - 1];
  }

  /** 후보가 하나도 없을 때 원인: 'settings'(식단·싫어요 등 내 설정) 또는 'recent'(최근 먹은 메뉴 제외) */
  function describeEmpty(info) {
    return info.inCategory - info.excludedBySettings === 0 ? 'settings' : 'recent';
  }

  /**
   * 메뉴 하나 추천.
   *  avoid: 이번에 이미 보여 준(넘긴) 메뉴 이름들. 후보를 한 바퀴 다 돌면 처음부터 다시 보여 줌(cycled: true)
   */
  function recommend({ settings, categories = [], history = [], skips = {}, avoid = [], now = Date.now(), rng = Math.random, menus = Data.MENUS }) {
    const info = buildPool({ settings, categories, history, now, menus });
    const result = { ...info, menu: null, cycled: false, emptyReason: null };

    let candidates = info.pool.filter((m) => !avoid.includes(m.name));
    if (!candidates.length && info.pool.length) {
      const last = avoid[avoid.length - 1];
      candidates = info.pool.length > 1 ? info.pool.filter((m) => m.name !== last) : info.pool;
      result.cycled = true;
    }
    if (!candidates.length) {
      result.emptyReason = describeEmpty(info);
      return result;
    }
    const stats = { skips, eaten: countBy(history) };
    const weights = candidates.map((m) => weightOf(m, settings, stats));
    result.menu = pickWeighted(candidates, weights, rng);
    return result;
  }

  // ---------- 기록 정리 ----------
  const pad = (n) => String(n).padStart(2, '0');
  function dayKey(ts) {
    const d = new Date(ts);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  /** 기록을 '날짜별(최신 날짜 먼저)'로 묶음. 같은 날 안에서도 최신 기록이 먼저 */
  function groupByDay(history) {
    const sorted = [...history].sort((a, b) => b.at - a.at);
    const groups = [];
    for (const item of sorted) {
      const key = dayKey(item.at);
      const last = groups[groups.length - 1];
      if (last && last.key === key) last.items.push(item);
      else groups.push({ key, items: [item] });
    }
    return groups;
  }

  /** 많이 먹은 메뉴 상위 n개 */
  function topEaten(history, n = 3) {
    return Object.entries(countBy(history))
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ko'))
      .slice(0, n);
  }

  // ---------- 백업 (내보내기 / 가져오기) ----------
  const BACKUP_APP = 'menuPicker';
  const BACKUP_MAX_BYTES = 1024 * 1024;   // 이보다 큰 파일은 거부 (정상 백업은 수십 KB)

  /** 저장 데이터 → 백업용 JSON 글자. 파일로 저장하거나 복사해서 보관할 수 있음 */
  function buildBackup(data, now = Date.now()) {
    return JSON.stringify({
      app: BACKUP_APP, version: 1, exportedAt: new Date(now).toISOString(),
      settings: data.settings, history: data.history, skips: data.skips,
      categories: data.categories, custom: data.custom, hidden: data.hidden,
    }, null, 2);
  }

  /**
   * 사용자가 가져온 글자를 검사하고, 앱이 쓰는 모양으로 정리.
   * 믿을 수 없는 입력이므로 JSON 파싱 → 표식 확인 → 항목별 normalize 순서로 걸러 냄.
   * 돌려주는 값: { ok: true, data, summary } 또는 { ok: false, error }
   */
  function parseBackup(text) {
    if (typeof text !== 'string' || !text.trim()) return { ok: false, error: '가져올 내용이 비어 있어요.' };
    if (text.length > BACKUP_MAX_BYTES) return { ok: false, error: '파일이 너무 커요. 이 앱에서 내보낸 백업 파일이 맞는지 확인해 주세요.' };
    let raw;
    try { raw = JSON.parse(text); } catch (e) { return { ok: false, error: 'JSON 형식이 아니에요. 내보내기로 만든 내용을 그대로 붙여 넣어 주세요.' }; }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.app !== BACKUP_APP) {
      return { ok: false, error: '이 앱의 백업 파일이 아니에요.' };
    }
    const history = Array.isArray(raw.history)
      ? raw.history.filter((h) => h && typeof h.name === 'string' && h.name.length <= 100 && Number.isFinite(h.at)).map((h) => ({ name: h.name, at: h.at })).slice(-500)
      : [];
    const skips = {};
    if (raw.skips && typeof raw.skips === 'object' && !Array.isArray(raw.skips)) {
      for (const [k, v] of Object.entries(raw.skips)) if (Number.isFinite(v) && v > 0) skips[k] = Math.min(v, 1000);
    }
    const data = {
      settings: normalizeSettings(raw.settings),
      history,
      skips,
      categories: Array.isArray(raw.categories) ? [...new Set(raw.categories.filter((k) => Data.CATEGORIES.some((c) => c.key === k)))] : [],
      custom: normalizeCustomMenus(raw.custom),
      hidden: normalizeHidden(raw.hidden),
    };
    return { ok: true, data, summary: { history: data.history.length, custom: data.custom.length, hidden: data.hidden.length } };
  }

  // 연관도순으로 받은 식당 목록을 가까운 순으로 다시 정렬. 거리를 모르는 곳은 맨 뒤, 같은 거리면 받은 순서 유지.
  function sortPlacesByDistance(places) {
    const list = Array.isArray(places) ? places.filter((p) => p && typeof p === 'object') : [];
    const dist = (p) => (Number.isFinite(p.distance) ? p.distance : Infinity);
    return list.map((p, i) => ({ p, i })).sort((a, b) => (dist(a.p) - dist(b.p)) || (a.i - b.i) || 0).map((x) => x.p);
  }

  // 주변 식당 검색어 후보. 앞에서부터 시도해 결과가 있으면 멈춘다.
  // 메뉴 이름이 너무 구체적이면(예: "산채비빔밥") 검색 결과가 0건이라서, 덜 구체적인 검색어로 차례로 넓힌다.
  const PLACE_CATEGORY_KEYWORD = {
    korean: '한식', stew: '탕', fastfood: '패스트푸드', cafe: '카페', chinese: '중식', bunsik: '분식', meat: '고깃집',
    jokbal: '족발', dosirak: '도시락', western: '양식', pizza: '피자', asian: '아시아음식', cutlet: '일식', night: '호프',
  };
  function placeQueries(menu) {
    const name = String((menu && menu.name) || '').replace(/[&·]/g, ' ').replace(/\s+/g, ' ').trim();
    const out = [];
    const add = (query, exact) => { if (query && query.length <= 30 && !out.some((o) => o.query === query)) out.push({ query, exact }); };
    // '세트·정식' 같은 흔한 말로만 검색하면 엉뚱한 가게가 나오므로, 넓힐 때는 이런 단어를 뺀다
    const GENERIC = new Set(['세트', '정식', '백반', '모둠', '플레이트']);
    const words = name.split(' ').filter((w) => w && !GENERIC.has(w));
    add(name && `${name} 맛집`, true);
    if (words.length === 1 && words[0] !== name) add(`${words[0]} 맛집`, false);   // 예: 생선구이 정식 → 생선구이
    if (words.length > 1) {
      add(`${words[words.length - 1]} 맛집`, false);   // 끝 단어: 보통 음식 종류 (예: 새우 오일 파스타 → 파스타)
      add(`${words[0]} 맛집`, false);                  // 첫 단어: 주재료 (예: 치킨 반반 → 치킨)
    }
    const kw = PLACE_CATEGORY_KEYWORD[menu && menu.category];
    if (kw) add(`${kw} 맛집`, false);
    return out;
  }

  // ---------- 둘이 정하기 ----------
  // 내 '싫어하는 재료'(와 채식 단계)를 링크 뒤쪽(#...)에 담아 보내고, 받은 사람은 두 사람 몫을 합쳐서 추천받는다.
  // # 뒤의 내용은 브라우저가 서버로 보내지 않으므로 서버·DB 없이 동작하고, 아무 데도 저장되지 않는다.
  const DUO_MAX = 60;

  /** 링크에서 읽은(= 믿을 수 없는) 값을 안전한 모양으로 정리. 쓸 내용이 없으면 null */
  function normalizePartner(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const known = new Set(ALL_INGREDIENTS);
    const dislikes = Array.isArray(r.dislikes)
      ? [...new Set(r.dislikes.filter((x) => typeof x === 'string' && known.has(x)))].slice(0, DUO_MAX)
      : [];
    const vegLevel = typeof r.vegLevel === 'string' && has(VEG_LEVELS, r.vegLevel) ? r.vegLevel : null;
    return dislikes.length || vegLevel ? { dislikes, vegLevel } : null;
  }

  /** 보낼 내용이 있나? (싫어하는 재료가 있거나 채식 모드) */
  function duoShareable(settings) {
    return !!settings && (settings.dislikes.length > 0 || settings.diet === 'veg');
  }

  /** 내 설정 → 링크 뒤에 붙일 문자열 ('#duo=1&d=…'). 보낼 게 없으면 '' */
  function buildDuoHash(settings) {
    if (!duoShareable(settings)) return '';
    const params = new URLSearchParams({ duo: '1' });
    if (settings.dislikes.length) params.set('d', settings.dislikes.join(','));
    if (settings.diet === 'veg') params.set('veg', settings.vegLevel);
    return `#${params.toString()}`;
  }

  /** 주소 뒤쪽(location.hash) → 상대방 설정. 둘이 정하기 링크가 아니거나 내용이 없으면 null */
  function parseDuoHash(hash) {
    const params = new URLSearchParams(String(hash || '').replace(/^#/, '').slice(0, 4000));
    if (params.get('duo') !== '1') return null;
    return normalizePartner({ dislikes: (params.get('d') || '').split(','), vegLevel: params.get('veg') });
  }

  /** 내 설정에 상대방 몫을 더한 '같이 먹을 때' 설정. 상대가 채식이면 그 단계가 먹지 않는 재료도 싫어요로 합친다 */
  function mergeWithPartner(settings, partner) {
    const p = normalizePartner(partner);
    if (!p) return settings;
    const banned = p.vegLevel ? VEG_LEVELS[p.vegLevel].banned : [];
    const dislikes = [...new Set([...settings.dislikes, ...p.dislikes, ...banned])];
    return { ...settings, dislikes, likes: settings.likes.filter((x) => !dislikes.includes(x)) };
  }

  return {
    DEFAULT_SETTINGS, VEG_LEVELS, RECENT_OPTIONS, ALL_INGREDIENTS, MAP_PROVIDERS, NAME_MAX, CUSTOM_MAX,
    normalizeSettings, preferenceOf, setPreference,
    validateCustomMenu, normalizeCustomMenus, normalizeHidden, activeMenus, mapSearchUrl, placeDetailUrl, normalizeName,
    exclusionReasons, excludedMenus, buildPool, describeEmpty, weightOf, pickWeighted, recommend,
    dayKey, groupByDay, topEaten, buildBackup, parseBackup, sortPlacesByDistance, placeQueries, PLACE_CATEGORY_KEYWORD,
    DUO_MAX, normalizePartner, duoShareable, buildDuoHash, parseDuoHash, mergeWithPartner,
  };
});
