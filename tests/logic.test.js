// 실행: 프로젝트 폴더에서  node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const Data = require('../data.js');
const L = require('../logic.js');

const base = () => L.normalizeSettings({});
const NOW = new Date('2026-12-16T12:00:00').getTime();
const DAY = 24 * 60 * 60 * 1000;

test('데이터: 메뉴 이름은 겹치지 않는다', () => {
  const names = Data.MENUS.map((m) => m.name);
  assert.equal(new Set(names).size, names.length);
});

test('데이터: 모든 카테고리에 메뉴가 있다', () => {
  for (const c of Data.CATEGORIES) {
    assert.ok(Data.MENUS.some((m) => m.category === c.key), `${c.label} 카테고리가 비어 있음`);
  }
});

test('데이터: 메뉴의 재료는 모두 체크리스트에 있고, 체크리스트 재료는 모두 어딘가에 쓰인다', () => {
  const known = new Set(L.ALL_INGREDIENTS);
  const used = new Set();
  for (const m of Data.MENUS) {
    for (const i of m.ingredients) {
      assert.ok(known.has(i), `${m.name}: 목록에 없는 재료 "${i}"`);
      used.add(i);
    }
  }
  for (const i of known) assert.ok(used.has(i), `쓰이지 않는 재료 "${i}"`);
});

test('싫어하는 재료가 들어간 메뉴는 후보에서 빠지고, 해제하면 다시 돌아온다', () => {
  let s = L.setPreference(base(), '당근', 'dislike');
  let pool = L.buildPool({ settings: s, categories: [], history: [], now: NOW }).pool;
  assert.ok(pool.every((m) => !m.ingredients.includes('당근')));
  assert.ok(!pool.some((m) => m.name === '비빔밥'));

  s = L.setPreference(s, '당근', 'none');
  pool = L.buildPool({ settings: s, categories: [], history: [], now: NOW }).pool;
  assert.ok(pool.some((m) => m.name === '비빔밥'));
});

test('좋아요와 싫어요는 동시에 가질 수 없다', () => {
  let s = L.setPreference(base(), '버섯', 'like');
  s = L.setPreference(s, '버섯', 'dislike');
  assert.deepEqual(s.likes, []);
  assert.deepEqual(s.dislikes, ['버섯']);
  assert.equal(L.preferenceOf(s, '버섯'), 'dislike');
});

test('채식 단계: 비건 / 락토오보 / 페스코', () => {
  const pool = (vegLevel) =>
    L.buildPool({ settings: { ...base(), diet: 'veg', vegLevel }, categories: [], history: [], now: NOW }).pool.map((m) => m.name);
  const vegan = pool('vegan');
  const ovolacto = pool('ovolacto');
  const pesco = pool('pesco');

  assert.ok(vegan.includes('된장찌개'));
  assert.ok(!vegan.includes('비빔냉면')); // 계란
  assert.ok(ovolacto.includes('비빔냉면'));
  assert.ok(!ovolacto.includes('연어 초밥')); // 해산물
  assert.ok(pesco.includes('연어 초밥'));
  assert.ok(!pesco.includes('삼겹살'));
  assert.ok(vegan.length < ovolacto.length && ovolacto.length < pesco.length);
});

test('다이어트·벌크업 모드는 플래그가 있는 메뉴만 남긴다', () => {
  const diet = L.buildPool({ settings: { ...base(), diet: 'diet' }, categories: [], history: [], now: NOW }).pool;
  const bulk = L.buildPool({ settings: { ...base(), diet: 'bulk' }, categories: [], history: [], now: NOW }).pool;
  assert.ok(diet.length > 0 && diet.every((m) => m.diet));
  assert.ok(bulk.length > 0 && bulk.every((m) => m.bulk));
});

test('최근 먹은 메뉴는 설정한 기간 동안만 제외된다', () => {
  const history = [{ name: '김치찌개', at: NOW - 2 * DAY }];
  const has = (recentDays) =>
    L.buildPool({ settings: { ...base(), recentDays }, categories: ['korean'], history, now: NOW }).pool.some((m) => m.name === '김치찌개');
  assert.equal(has(0), true);
  assert.equal(has(1), true); // 2일 전이라 1일 기준에는 해당 없음
  assert.equal(has(3), false);
  assert.equal(has(7), false);
});

test('카테고리를 고르면 그 안에서만 추천한다', () => {
  for (let i = 0; i < 30; i++) {
    const r = L.recommend({ settings: base(), categories: ['pizza', 'chinese'], now: NOW });
    assert.ok(['pizza', 'chinese'].includes(r.menu.category));
  }
});

test('좋아하는 재료가 있는 메뉴가 더 높은 가중치를 가진다', () => {
  const s = L.setPreference(base(), '치즈·유제품', 'like');
  const cheese = Data.MENUS.find((m) => m.name === '마르게리타 피자');
  const plain = Data.MENUS.find((m) => m.name === '설렁탕');
  assert.ok(L.weightOf(cheese, s) > L.weightOf(plain, s));
});

test('다른 메뉴로 넘긴 횟수가 많을수록 가중치가 줄어든다', () => {
  const m = Data.MENUS[0];
  assert.ok(L.weightOf(m, base(), { skips: { [m.name]: 4 } }) < L.weightOf(m, base(), { skips: {} }));
});

test('룰렛: 난수 값에 따라 정해진 항목이 뽑힌다', () => {
  const items = ['a', 'b', 'c'];
  const w = [1, 1, 2];
  assert.equal(L.pickWeighted(items, w, () => 0), 'a');
  assert.equal(L.pickWeighted(items, w, () => 0.3), 'b');
  assert.equal(L.pickWeighted(items, w, () => 0.99), 'c');
});

test('avoid에 넣은 메뉴는 다시 안 나오고, 모두 소진되면 한 바퀴 돌았다고 알린다', () => {
  const settings = base();
  const pool = L.buildPool({ settings, categories: ['pizza'], history: [], now: NOW }).pool.map((m) => m.name);
  const r1 = L.recommend({ settings, categories: ['pizza'], avoid: pool.slice(1), now: NOW });
  assert.equal(r1.menu.name, pool[0]);
  assert.equal(r1.cycled, false);

  const r2 = L.recommend({ settings, categories: ['pizza'], avoid: pool, now: NOW });
  assert.equal(r2.cycled, true);
  assert.notEqual(r2.menu.name, pool[pool.length - 1]); // 방금 본 메뉴가 바로 또 나오지 않음
});

test('후보가 없으면 이유를 알려준다', () => {
  const vegan = { ...base(), diet: 'veg', vegLevel: 'vegan' };
  const r = L.recommend({ settings: vegan, categories: ['meat'], now: NOW });
  assert.equal(r.menu, null);
  assert.equal(r.emptyReason, 'settings');

  const history = [{ name: '된장찌개', at: NOW }, { name: '청국장', at: NOW }];
  const only = L.buildPool({ settings: vegan, categories: ['korean'], history: [], now: NOW }).pool;
  const allEaten = only.map((m) => ({ name: m.name, at: NOW }));
  const r2 = L.recommend({ settings: vegan, categories: ['korean'], history: allEaten, now: NOW });
  assert.equal(r2.menu, null);
  assert.equal(r2.emptyReason, 'recent');
  assert.ok(history.length === 2);
});

test('깨진 저장값도 안전하게 복구한다', () => {
  const s = L.normalizeSettings({ diet: 'zzz', vegLevel: 1, dislikes: ['당근', '없는재료', '당근'], likes: ['당근', '버섯'], recentDays: 99 });
  assert.equal(s.diet, 'none');
  assert.equal(s.recentDays, 3);
  assert.deepEqual(s.dislikes, ['당근']);
  assert.deepEqual(s.likes, ['버섯']); // 싫어요와 겹치는 건 제거
  assert.deepEqual(L.normalizeSettings(null), L.normalizeSettings(undefined));
});

test('기록은 날짜별로(최신순) 묶이고, 자주 먹은 메뉴 순위가 나온다', () => {
  const history = [
    { name: 'A', at: new Date('2026-12-14T19:00:00').getTime() },
    { name: 'B', at: new Date('2026-12-16T08:00:00').getTime() },
    { name: 'A', at: new Date('2026-12-16T12:30:00').getTime() },
  ];
  const groups = L.groupByDay(history);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].key, '2026-12-16');
  assert.deepEqual(groups[0].items.map((i) => i.name), ['A', 'B']);
  assert.deepEqual(L.topEaten(history, 1), [{ name: 'A', count: 2 }]);
});

// ---------- 내 메뉴 / 숨기기 / 지도 검색 ----------
const allNames = () => Data.MENUS.map((m) => m.name);

test('내 메뉴 검증: 정상 입력은 정리된 메뉴로 돌려준다', () => {
  const r = L.validateCustomMenu(
    { name: '  엄마표   김치전 ', category: 'korean', ingredients: ['김치', '없는재료', '김치', '파'], diet: 1, bulk: 0 },
    allNames(),
  );
  assert.equal(r.ok, true);
  assert.equal(r.menu.name, '엄마표 김치전');
  assert.deepEqual(r.menu.ingredients, ['김치', '파']);
  assert.equal(r.menu.diet, true);
  assert.equal(r.menu.bulk, false);
  assert.equal(r.menu.custom, true);
});

test('내 메뉴 검증: 이름·카테고리 오류와 중복(공백·대소문자 무시)을 잡는다', () => {
  const bad = (input, existing = allNames()) => L.validateCustomMenu(input, existing);
  assert.ok(bad({ name: '   ', category: 'korean' }).errors.name);
  assert.ok(bad({ name: 'a'.repeat(L.NAME_MAX + 1), category: 'korean' }).errors.name);
  assert.ok(bad({ name: '<b>', category: 'korean' }).errors.name);
  assert.ok(bad({ name: '김치 찌개', category: 'korean' }).errors.name); // 기본 메뉴 '김치찌개'와 중복
  assert.ok(bad({ name: '새메뉴', category: 'nope' }).errors.category);
  assert.ok(bad(null).errors.name);
  assert.ok(L.validateCustomMenu({ name: '새메뉴', category: 'korean' }, allNames(), L.CUSTOM_MAX).errors.limit);
});

test('저장된 내 메뉴·숨긴 메뉴가 깨져 있어도 복구한다', () => {
  const custom = L.normalizeCustomMenus([
    { name: '엄마표 김치전', category: 'korean', ingredients: ['김치'] },
    { name: '엄마표 김치전', category: 'korean' },   // 중복
    { name: '김치찌개', category: 'korean' },         // 기본 메뉴와 중복
    { name: '', category: 'korean' },                 // 이름 없음
    'garbage', null, 42,
  ]);
  assert.deepEqual(custom.map((m) => m.name), ['엄마표 김치전']);
  assert.deepEqual(L.normalizeCustomMenus('x'), []);
  assert.deepEqual(L.normalizeHidden(['김치찌개', '없는메뉴', '김치찌개', 5]), ['김치찌개']);
  assert.deepEqual(L.normalizeHidden(undefined), []);
});

test('숨긴 메뉴는 추천에서 빠지고, 내 메뉴는 추천 후보에 들어온다', () => {
  const mine = L.validateCustomMenu({ name: '엄마표 김치전', category: 'korean', ingredients: ['김치'] }, allNames()).menu;
  const menus = L.activeMenus([mine], ['김치찌개']);
  assert.ok(!menus.some((m) => m.name === '김치찌개'));
  assert.ok(menus.some((m) => m.name === '엄마표 김치전'));

  const pool = L.buildPool({ settings: base(), categories: ['korean'], history: [], now: NOW, menus }).pool;
  assert.ok(pool.some((m) => m.name === '엄마표 김치전'));
  assert.ok(!pool.some((m) => m.name === '김치찌개'));

  // 내 메뉴도 싫어하는 재료 필터를 똑같이 적용받는다
  const s = L.setPreference(base(), '김치', 'dislike');
  const pool2 = L.buildPool({ settings: s, categories: ['korean'], history: [], now: NOW, menus }).pool;
  assert.ok(!pool2.some((m) => m.name === '엄마표 김치전'));

  const r = L.recommend({ settings: base(), categories: ['korean'], now: NOW, menus: [mine] });
  assert.equal(r.menu.name, '엄마표 김치전');
});

test('지도 검색 주소: 이름을 안전하게 인코딩하고 지도 앱별 형식을 쓴다', () => {
  const naver = L.mapSearchUrl('naver', '김치찌개');
  assert.equal(naver, 'https://map.naver.com/p/search/' + encodeURIComponent('김치찌개 맛집'));
  assert.ok(L.mapSearchUrl('kakao', '김치찌개').startsWith('https://map.kakao.com/link/search/'));
  assert.ok(L.mapSearchUrl('google', '김치찌개').startsWith('https://www.google.com/maps/search/?api=1&query='));
  // & · 같은 문자는 공백으로 바뀌고, 주소 구조(?, #, &)를 깨지 못한다
  const tricky = L.mapSearchUrl('google', '베이글 & 크림치즈?x=1#y');
  assert.equal(new URL(tricky).searchParams.get('query'), '베이글 크림치즈?x=1#y 맛집');
  assert.equal(new URL(tricky).hash, '');
  // 모르는 지도 앱이면 기본값(네이버)
  assert.ok(L.mapSearchUrl('???', '피자').startsWith('https://map.naver.com/'));
});

test('설정: 지도 앱 값도 검증한다', () => {
  assert.equal(L.normalizeSettings({}).mapProvider, 'naver');
  assert.equal(L.normalizeSettings({ mapProvider: 'kakao' }).mapProvider, 'kakao');
  assert.equal(L.normalizeSettings({ mapProvider: 'evil' }).mapProvider, 'naver');
});

// ---------- 백업 ----------
test('백업: 내보낸 내용을 그대로 가져오면 같은 데이터가 복원된다', () => {
  const data = {
    settings: L.setPreference(base(), '당근', 'dislike'),
    history: [{ name: '김치찌개', at: NOW }],
    skips: { 피자: 2 },
    categories: ['korean'],
    custom: [L.validateCustomMenu({ name: '엄마표 김치전', category: 'korean', ingredients: ['김치'] }, [], 0).menu],
    hidden: ['된장찌개'],
  };
  const r = L.parseBackup(L.buildBackup(data, NOW));
  assert.ok(r.ok);
  assert.deepEqual(r.data, data);
  assert.deepEqual(r.summary, { history: 1, custom: 1, hidden: 1 });
});

test('백업: 잘못된 입력은 거부한다 (빈 값, JSON 아님, 다른 앱 파일, 너무 큰 파일)', () => {
  assert.equal(L.parseBackup('').ok, false);
  assert.equal(L.parseBackup('   ').ok, false);
  assert.equal(L.parseBackup('{깨진 json').ok, false);
  assert.equal(L.parseBackup('[1,2,3]').ok, false);
  assert.equal(L.parseBackup(JSON.stringify({ app: 'other' })).ok, false);
  assert.equal(L.parseBackup(null).ok, false);
  assert.equal(L.parseBackup('x'.repeat(1024 * 1024 + 1)).ok, false);
});

test('백업: 값이 일부 깨져 있어도 쓸 수 있는 것만 남기고 복구한다', () => {
  const r = L.parseBackup(JSON.stringify({
    app: 'menuPicker',
    settings: { diet: '엉뚱한값', dislikes: ['당근', '없는재료'] },
    history: [{ name: '피자', at: NOW }, { name: 5, at: 1 }, null],
    skips: { 피자: 'a', 파스타: 3 },
    categories: ['korean', 'nope', 'korean'],
    custom: [{ name: '<script>', category: 'korean' }, { name: '정상 메뉴', category: 'korean', ingredients: ['파'] }],
    hidden: ['된장찌개', '없는 메뉴'],
  }));
  assert.ok(r.ok);
  assert.equal(r.data.settings.diet, 'none');
  assert.deepEqual(r.data.settings.dislikes, ['당근']);
  assert.deepEqual(r.data.history, [{ name: '피자', at: NOW }]);
  assert.deepEqual(r.data.skips, { 파스타: 3 });
  assert.deepEqual(r.data.categories, ['korean']);
  assert.deepEqual(r.data.custom.map((m) => m.name), ['정상 메뉴']);
  assert.deepEqual(r.data.hidden, ['된장찌개']);
});

test('주변 식당: 가까운 순으로 정렬하고, 거리 없는 곳은 뒤로, 같은 거리는 받은 순서를 지킨다', () => {
  const L = require('../logic.js');
  const input = [
    { name: 'C', distance: 300 }, { name: 'none' }, { name: 'A', distance: 100 },
    { name: 'B1', distance: 200 }, { name: 'B2', distance: 200 }, null, { name: 'nan', distance: NaN },
  ];
  assert.deepEqual(L.sortPlacesByDistance(input).map((p) => p.name), ['A', 'B1', 'B2', 'C', 'none', 'nan']);
  assert.equal(input.length, 7, '원본 배열은 바꾸지 않는다');
  assert.deepEqual(L.sortPlacesByDistance(undefined), []);
});

test('주변 식당 검색어: 이름 → 끝 단어 → 첫 단어 → 음식 종류 순으로 넓히고, 중복·너무 긴 건 뺀다', () => {
  assert.deepEqual(L.placeQueries({ name: '버터치킨 커리', category: 'asian' }), [
    { query: '버터치킨 커리 맛집', exact: true },
    { query: '커리 맛집', exact: false },
    { query: '버터치킨 맛집', exact: false },
    { query: '아시아음식 맛집', exact: false },
  ]);
  // '세트·정식' 같은 흔한 말은 넓힐 때 쓰지 않는다 (엉뚱한 가게가 나옴)
  assert.deepEqual(L.placeQueries({ name: '족발 & 냉면 세트', category: 'jokbal' }).map((o) => o.query),
    ['족발 냉면 세트 맛집', '냉면 맛집', '족발 맛집']);
  assert.deepEqual(L.placeQueries({ name: '생선구이 정식', category: 'korean' }).map((o) => o.query), ['생선구이 정식 맛집', '생선구이 맛집', '한식 맛집']);
  // 한 단어 메뉴는 끝 단어 단계가 없다
  assert.deepEqual(L.placeQueries({ name: '딤섬', category: 'chinese' }).map((o) => o.query), ['딤섬 맛집', '중식 맛집']);
  // 특수문자(& ·)는 공백으로 바뀐다
  assert.equal(L.placeQueries({ name: '샐러드&포케', category: 'western' })[0].query, '샐러드 포케 맛집');
  // 알 수 없는 카테고리·빈 이름·null도 죽지 않는다
  assert.deepEqual(L.placeQueries({ name: '무언가', category: 'zzz' }).map((o) => o.query), ['무언가 맛집']);
  assert.deepEqual(L.placeQueries({ name: '', category: 'korean' }).map((o) => o.query), ['한식 맛집']);
  assert.deepEqual(L.placeQueries(null), []);
  // 30자를 넘는 검색어는 서버가 거절하므로 만들지 않는다
  assert.ok(L.placeQueries({ name: '가'.repeat(40), category: 'korean' }).every((o) => o.query.length <= 30));
});

test('주변 식당 검색어: 모든 기본 메뉴가 유효한 검색어를 가진다 (음식 종류 검색어도 정의됨)', () => {
  for (const m of Data.MENUS) {
    const qs = L.placeQueries(m);
    assert.ok(qs.length >= 1, `${m.name}: 후보가 없음`); // 이름이 음식 종류와 같으면(예: 족발) 중복이라 1개
    assert.equal(qs[0].exact, true);
    assert.ok(qs.every((o) => o.query.length >= 2 && o.query.length <= 30));
    assert.ok(L.PLACE_CATEGORY_KEYWORD[m.category], `${m.name}: 카테고리 ${m.category}의 검색어가 없음`);
  }
});

// ---------- 둘이 정하기 ----------
test('둘이 정하기: 링크를 만들었다가 다시 읽으면 같은 내용이 나온다', () => {
  const mine = L.normalizeSettings({ dislikes: ['당근', '치즈·유제품', '오이'], diet: 'veg', vegLevel: 'pesco' });
  const hash = L.buildDuoHash(mine);
  assert.ok(hash.startsWith('#duo=1'));
  assert.ok(!hash.includes('치즈·유제품'), '주소에는 인코딩된 글자만 들어간다');
  assert.deepEqual(L.parseDuoHash(hash), { dislikes: ['당근', '치즈·유제품', '오이'], vegLevel: 'pesco' });
  // 채식 모드가 아니면 채식 단계는 보내지 않는다
  assert.equal(L.parseDuoHash(L.buildDuoHash(L.normalizeSettings({ dislikes: ['당근'], diet: 'diet', vegLevel: 'vegan' }))).vegLevel, null);
});

test('둘이 정하기: 보낼 게 없으면 링크를 만들지 않는다', () => {
  assert.equal(L.duoShareable(base()), false);
  assert.equal(L.buildDuoHash(base()), '');
  assert.equal(L.duoShareable(L.normalizeSettings({ diet: 'veg' })), true);   // 채식만 있어도 보낼 수 있다
  assert.equal(L.duoShareable(L.normalizeSettings({ dislikes: ['당근'] })), true);
});

test('둘이 정하기: 링크 내용은 믿지 않는다 (모르는 재료·이상한 값·너무 많은 값은 버림)', () => {
  assert.equal(L.parseDuoHash(''), null);
  assert.equal(L.parseDuoHash('#'), null);
  assert.equal(L.parseDuoHash('#other=1&d=당근'), null, '우리 링크 표식(duo=1)이 없으면 무시');
  assert.equal(L.parseDuoHash('#duo=1'), null, '내용이 없으면 무시');
  assert.equal(L.parseDuoHash('#duo=1&d=<script>alert(1)</script>,없는재료'), null);
  assert.deepEqual(L.parseDuoHash('#duo=1&d=<b>,당근,당근,__proto__&veg=constructor'), { dislikes: ['당근'], vegLevel: null });
  assert.equal(L.parseDuoHash('#duo=1&veg=__proto__'), null);
  const many = Array(5000).fill('당근').join(',');
  assert.ok(L.parseDuoHash(`#duo=1&d=${many}`).dislikes.length <= L.DUO_MAX);
  assert.equal(L.normalizePartner(null), null);
  assert.equal(L.normalizePartner('문자열'), null);
  assert.equal(L.normalizePartner({ dislikes: '당근' }), null, '배열이 아니면 무시');
});

test('둘이 정하기: 두 사람의 싫어요를 합치고, 원래 내 설정은 바꾸지 않는다', () => {
  const mine = L.normalizeSettings({ dislikes: ['당근'], likes: ['오이', '파'] });
  const merged = L.mergeWithPartner(mine, { dislikes: ['오이', '양파'], vegLevel: null });
  assert.deepEqual(merged.dislikes.sort(), ['당근', '양파', '오이'].sort());
  assert.deepEqual(merged.likes, ['파'], '상대가 싫어하는 재료는 내 좋아요에서 빠진다');
  assert.deepEqual(mine.dislikes, ['당근']);
  assert.deepEqual(mine.likes, ['오이', '파']);
  // 상대가 없거나 쓸 수 없는 값이면 내 설정 그대로
  assert.equal(L.mergeWithPartner(mine, null), mine);
  assert.equal(L.mergeWithPartner(mine, { dislikes: ['없는재료'] }), mine);
});

test('둘이 정하기: 상대가 채식이면 그 단계가 먹지 않는 재료가 모두 제외된다', () => {
  const mine = base();
  const merged = L.mergeWithPartner(mine, { dislikes: [], vegLevel: 'ovolacto' });
  const pool = L.buildPool({ settings: merged, categories: [], history: [], now: NOW }).pool;
  assert.ok(pool.length > 0 && pool.length < Data.MENUS.length);
  for (const m of pool) {
    assert.ok(!m.ingredients.some((i) => L.VEG_LEVELS.ovolacto.banned.includes(i)), `${m.name}에 고기·해산물이 들어 있음`);
  }
  // 합친 결과는 두 사람 중 누구의 싫어요 재료도 들어 있지 않다
  const both = L.mergeWithPartner(L.normalizeSettings({ dislikes: ['당근'] }), { dislikes: ['오이'] });
  for (const m of L.buildPool({ settings: both, categories: [], history: [], now: NOW }).pool) {
    assert.ok(!m.ingredients.includes('당근') && !m.ingredients.includes('오이'));
  }
});

test('설정 복구: 상속 이름(constructor 등)은 기본값으로 되돌린다', () => {
  const s = L.normalizeSettings({ vegLevel: 'constructor', mapProvider: '__proto__' });
  assert.equal(s.vegLevel, 'ovolacto');
  assert.equal(s.mapProvider, 'naver');
  assert.ok(L.mapSearchUrl('toString', '김치찌개').startsWith('https://map.naver.com/'));
});

test('가게 상세 주소: 기본은 네이버지도에서 이름+동네 검색, 카카오는 장소 페이지', () => {
  const place = { name: '맛있는 집', address: '광주 북구 우치로 123 2층', url: 'https://place.map.kakao.com/1' };
  const naver = L.placeDetailUrl('naver', place);
  assert.ok(naver.startsWith('https://map.naver.com/p/search/'));
  assert.equal(decodeURIComponent(naver.split('/p/search/')[1]), '맛있는 집 광주 북구 우치로');
  assert.equal(L.placeDetailUrl('kakao', place), 'https://place.map.kakao.com/1');
  assert.ok(L.placeDetailUrl('kakao', { ...place, url: 'https://evil.example/x' }).startsWith('https://map.kakao.com/link/search/'));
  assert.ok(L.placeDetailUrl('google', place).startsWith('https://www.google.com/maps/search/'));
  assert.ok(L.placeDetailUrl('???', place).startsWith('https://map.naver.com/'));
  assert.ok(L.placeDetailUrl('toString', place).startsWith('https://map.naver.com/'));
  assert.equal(L.placeDetailUrl('naver', { name: '  ', address: 'x' }), '');
  assert.equal(L.placeDetailUrl('naver', null), '');
  // 이름에 섞인 특수문자가 주소 구조를 깨지 못함
  const tricky = L.placeDetailUrl('naver', { name: '가게/../?a=1#b', address: '' });
  assert.ok(!tricky.slice('https://map.naver.com/p/search/'.length).match(/[/?#]/));
});
