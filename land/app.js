import * as L from './vendor/leaflet/leaflet-src.esm.js';
import { CHECKS, createApi } from './api.js';
import { DEMO_CENTER, DEMO_PNU, demoApi } from './demo.js';
import {
  buildLimits, contains, eumUrl, geometryArea, groupUses, hostOf, interiorPoint, parcelFacts, parsePnu, percent,
  polygonsOf, priceHistory, pyeong, splitAddress, sqm, toNumber, won, zoneFamily,
} from './lib.js';

const $ = (id) => document.getElementById(id);
const PARCEL_ZOOM = 17;
const wide = matchMedia('(min-width: 860px)');

// ---------- 저장소 ----------
const store = {
  get(name, fallback) {
    try {
      return JSON.parse(localStorage.getItem(`land.${name}`)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(name, value) {
    try {
      localStorage.setItem(`land.${name}`, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  },
};

// ---------- DOM 도우미 (외부 문자열은 항상 텍스트로만 넣는다) ----------
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

// 파일을 바로 연 경우처럼 주소를 바꿀 수 없는 곳에서는 조용히 넘어간다
function setUrl(url) {
  try {
    history.replaceState(null, '', url);
  } catch {}
}

let toastTimer;
function toast(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), 3600);
}

// ---------- 지도 ----------
const map = L.map('map', { zoomControl: false, preferCanvas: true, maxZoom: 20, minZoom: 7 });
map.attributionControl.setPrefix(false).setPosition('bottomleft');
const lotLayer = L.layerGroup().addTo(map);
const picked = L.geoJSON(null, {
  interactive: false,
  style: { color: '#c8391f', weight: 3.5, fillColor: '#c8391f', fillOpacity: 0.16 },
}).addTo(map);

let api = null;
let demo = false;
let lots = [];
let lotRun = 0;
let tiles = [];
let current = null;

function setTiles() {
  tiles.forEach((t) => t.remove());
  tiles = [];
  $('map').classList.toggle('no-tiles', !api?.tile);
  $('base').hidden = !api?.tile;
  if (!api?.tile) return;
  const sat = $('base').getAttribute('aria-pressed') === 'true';
  const opt = { maxZoom: 20, maxNativeZoom: 18, minZoom: 7, attribution: '© 국토교통부 브이월드' };
  const layers = sat ? [['Satellite', 'jpeg'], ['Hybrid', 'png']] : [['Base', 'png']];
  tiles = layers.map(([name, ext]) => L.tileLayer(api.tile(name, ext), opt).addTo(map));
}

async function loadLots() {
  const run = ++lotRun;
  const near = map.getZoom() >= PARCEL_ZOOM;
  $('hint').hidden = near || !api || !$('sheet').hidden;
  if (!api || !near) {
    lots = [];
    lotLayer.clearLayers();
    return;
  }
  const b = map.getBounds().pad(0.1);
  let found;
  try {
    found = await api.parcelsIn([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map((n) => n.toFixed(6)));
  } catch (e) {
    if (run === lotRun) toast(e.message);
    return;
  }
  if (run !== lotRun) return;
  lots = found;
  lotLayer.clearLayers();
  const sat = $('base').getAttribute('aria-pressed') === 'true';
  const style = { color: sat ? '#ffe9a8' : '#7a7f6f', weight: 1.1, fill: false, interactive: false };
  lotLayer.addLayer(L.geoJSON({ type: 'FeatureCollection', features: lots }, { style, interactive: false }));
  if (map.getZoom() < 18) return;
  // 지번이 서로 겹치면 선택한 필지, 큰 필지 순으로 남긴다. 더 확대하면 나머지도 보인다
  const area = new Map(lots.map((f) => [f, f.properties?.pnu === current?.pnu ? Infinity : geometryArea(f.geometry)]));
  const placed = [];
  for (const f of [...lots].sort((p, q) => area.get(q) - area.get(p))) {
    const text = String(f.properties?.jibun ?? '').replace(/\s+/g, '');
    const at = labelPoint(f);
    if (!text || !map.getBounds().contains(at)) continue;
    const { x, y } = map.latLngToContainerPoint(at);
    const half = text.length * 3.6 + 5;
    if (placed.some((o) => Math.abs(o.x - x) < o.half + half && Math.abs(o.y - y) < 15)) continue;
    placed.push({ x, y, half });
    lotLayer.addLayer(
      L.tooltip({ permanent: true, direction: 'center', className: 'lot', interactive: false })
        .setLatLng(at)
        .setContent(document.createTextNode(text)),
    );
  }
}

function labelPoint(feature) {
  const [x, y] = interiorPoint(feature.geometry) ?? [0, 0];
  return L.latLng(y, x);
}

let moveTimer;
map.on('moveend', () => {
  clearTimeout(moveTimer);
  moveTimer = setTimeout(loadLots, 250);
  const c = map.getCenter();
  if (!demo && api) store.set('view', [c.lat, c.lng, map.getZoom()]);
});

map.on('click', async ({ latlng }) => {
  closeResults();
  if (!api) return;
  if (map.getZoom() < PARCEL_ZOOM - 1) {
    map.setView(latlng, PARCEL_ZOOM + 1);
    return;
  }
  const point = [latlng.lng, latlng.lat];
  const hit = lots.find((f) => contains(f.geometry, point));
  await pick(() => hit ?? api.parcelAt(point), { fit: false });
});

// ---------- 필지 선택 ----------
let pickRun = 0;
async function pick(load, { fit = true } = {}) {
  const run = ++pickRun;
  let feature;
  try {
    feature = await load();
  } catch (e) {
    if (run === pickRun) toast(e.message);
    return;
  }
  if (run !== pickRun) return;
  if (!feature || !polygonsOf(feature.geometry).length) {
    toast('이 위치에서 등록된 필지를 찾지 못했습니다.');
    return;
  }
  show(feature, fit);
}

function show(feature, fit) {
  const { pnu, addr } = feature.properties;
  picked.clearLayers().addData(feature);
  const bounds = picked.getBounds();
  current = { pnu, addr, feature, center: labelPoint(feature), ...splitAddress(addr, pnu) };
  setUrl(`${demo ? '?demo' : location.pathname}#${pnu}`);
  $('sheet').hidden = false;
  $('hint').hidden = true;
  $('body').scrollTop = 0;
  renderSheet(current);
  const pad = wide.matches
    ? { paddingTopLeft: [450, 60], paddingBottomRight: [60, 60] }
    : { paddingTopLeft: [40, 90], paddingBottomRight: [40, 290] };
  if (fit) map.fitBounds(bounds, { ...pad, maxZoom: 19 });
  else map.panInside(current.center, pad);
}

// ---------- 필지 정보 ----------
function renderSheet(land) {
  // 필지 경계 응답에 함께 온 값으로 먼저 채우고, 토지대장이 오면 바꾼다
  const mapArea = geometryArea(land.feature.geometry);
  const known = parcelFacts(land.feature);
  const priceCell = (p) => [won(p.price), p.year && h('small', null, `${p.year}년 기준`)].filter(Boolean);
  const facts = {
    area: h('dd', null, sqm(mapArea), h('small', null, '도면에서 계산')),
    jimok: h('dd', null, known.jimok || '…'),
    price: h('dd', null, ...(known.price ? priceCell(known.price) : ['…'])),
  };
  const saveBtn = h('button', { type: 'button', 'aria-pressed': String(isSaved(land.pnu)), onclick: toggleSaved });
  saveBtn.textContent = isSaved(land.pnu) ? '저장됨' : '저장';

  const { lat, lng } = land.center;
  const external = (props, label) =>
    demo
      ? h('button', { type: 'button', class: props.class, onclick: () => toast('예시 화면에서는 열리지 않습니다.') }, label)
      : h('a', { ...props, target: '_blank', rel: 'noopener' }, label);

  const uses = h('div');
  const drawing = h('section', { hidden: '' });
  const laws = h('section', { hidden: '' });
  const limits = h('div');
  const build = h('section', { hidden: '' });
  const traits = h('div');
  const prices = h('div');

  $('body').replaceChildren(
    h('p', { class: 'region' }, land.region || '주소 정보 없음'),
    h('h1', null, land.title),
    h('dl', { class: 'facts' },
      h('div', null, h('dt', null, '대지면적'), facts.area),
      h('div', null, h('dt', null, '지목'), facts.jimok),
      h('div', null, h('dt', null, '공시지가(㎡당)'), facts.price)),
    h('div', { class: 'actions' },
      external({ class: 'primary', href: eumUrl(land.pnu) }, '토지이음 원문'),
      external({ href: `https://map.kakao.com/link/roadview/${lat},${lng}` }, '로드뷰'),
      saveBtn,
      h('button', { type: 'button', onclick: share }, '공유')),
    h('section', null, h('h2', null, '지역·지구 지정'), uses),
    drawing,
    h('section', null, h('h2', null, '건축 규모 한도'), limits),
    build,
    laws,
    h('section', null, h('h2', null, '토지 특성'), traits),
    h('section', null, h('h2', null, '개별공시지가'), prices),
    h('section', null,
      h('dl', { class: 'rows' }, h('div', null, h('dt', null, '필지고유번호'), h('dd', null, land.pnu))),
      h('p', { class: 'note' }, demo
        ? '화면 확인용으로 만든 가상 필지입니다.'
        : '토지이음과 브이월드(국토교통부) 자료를 그대로 보여드리는 참고용 정보입니다. 계약이나 인허가 전에는 토지이용계획확인서와 관할 구청에서 확인하세요.')),
  );

  // 항목별로 따로 불러오고, 실패한 항목만 다시 시도할 수 있게 한다
  const live = () => current === land;
  let area = null;
  let grouped = null;
  let ratios = null;
  let heights = null;

  const drawLimits = () => {
    if (grouped) renderLimits(limits, buildLimits(grouped, area ?? mapArea, ratios?.zones), { estimated: area == null, ratios, heights });
  };
  const setArea = (value) => {
    if (value) area ??= value;
    facts.area.replaceChildren(sqm(area ?? mapArea), h('small', null, area ? pyeong(area) : '도면에서 계산'));
  };

  /** 토지이음에서 읽은 내용으로 채운다 */
  const fillFromEum = (page) => {
    grouped = { plan: page.plan, other: page.other };
    setArea(page.area);
    if (page.jimok) facts.jimok.replaceChildren(page.jimok);
    renderUses(uses, { ...grouped, extra: page.extra }, '');
    renderDrawing(drawing, page.drawing, land.pnu, live);
    renderFacilities(build, page, land.pnu);
    renderLaws(laws, page, land.pnu);
    drawLimits();
    // 조례 비율과 높이 제한은 따로 받아 오는 대로 덧붙인다
    api.eum.ratios(land.pnu, page.codes).then((r) => (ratios = r), () => (ratios = { zones: [], failed: true })).then(() => live() && drawLimits());
    api.eum.heights(land.pnu, page.codes).then((r) => (heights = r), () => (heights = { north: [], laws: [], failed: true })).then(() => live() && drawLimits());
  };

  section(live, traits, async () => {
    const [ledger, traitRows] = await Promise.allSettled([api.ledger(land.pnu), api.traits(land.pnu)]);
    if (!live()) return;
    if (ledger.status === 'rejected' && traitRows.status === 'rejected') {
      if (facts.jimok.textContent === '…') facts.jimok.replaceChildren('확인 못함');
      throw ledger.reason;
    }
    const reg = ledger.value?.[0] ?? {};
    const t = latest(traitRows.value ?? []) ?? {};
    setArea(toNumber(reg.lndpclAr) ?? toNumber(t.lndpclAr));
    const jimok = reg.lndcgrCodeNm || t.lndcgrCodeNm;
    if (jimok) facts.jimok.replaceChildren(jimok);
    else if (facts.jimok.textContent === '…') facts.jimok.replaceChildren('없음');
    traits.replaceChildren(rows([
      ['소유 구분', reg.posesnSeCodeNm],
      ['이용 상황', t.ladUseSittnNm],
      ['지형 높이', t.tpgrphHgCodeNm],
      ['지형 형상', t.tpgrphFrmCodeNm],
      ['도로 접면', t.roadSideCodeNm],
      ['도면상 면적', sqm(mapArea)],
    ]));
    drawLimits();
  });

  section(live, uses, async () => {
    limits.replaceChildren(h('p', { class: 'wait' }, '용도지역을 확인하고 있습니다'));
    let eumReason = '';
    if (api.eum) {
      const page = await api.eum.page(land.pnu).catch((e) => ((eumReason = e.message), null));
      if (!live()) return;
      if (page) return fillFromEum(page);
    }
    // 토지이음을 못 읽으면 브이월드의 토지이용계획 속성으로 채운다
    let records;
    let note = '';
    try {
      let reason = '';
      records = await api.uses(land.pnu).catch((e) => ((reason = e.message), []));
      // 토지이용계획 속성을 못 받으면 지도 자료의 용도지역과 주요 지구·구역으로 대신한다
      if (!records.length && api.mapUses) {
        const map = await api.mapUses(land.feature.geometry);
        records = map.records;
        note = [
          reason && `토지이용계획 전체 목록을 받지 못했습니다. ${reason}`,
          '용도지역과 주요 지구·구역만 지도 자료로 확인했습니다. 나머지 지정 사항은 토지이음 원문에서 확인하세요.',
          map.failed.length && `응답이 없어 확인 못한 항목: ${map.failed.join(', ')}`,
        ].filter(Boolean).join('\n');
      }
    } catch (e) {
      if (live()) limits.replaceChildren(h('p', { class: 'wait' }, '지역·지구를 불러오면 계산합니다.'));
      throw e;
    }
    if (!live()) return;
    grouped = groupUses(records);
    renderUses(uses, grouped, [eumReason, note].filter(Boolean).join('\n'));
    drawLimits();
  });

  section(live, prices, async () => {
    let history;
    try {
      history = priceHistory(await api.prices(land.pnu));
    } catch (e) {
      if (!known.price) {
        if (live()) facts.price.replaceChildren('확인 못함');
        throw e;
      }
      history = [];
    }
    if (!live()) return;
    if (!history.length && known.price) history = [{ ...known.price, change: null }];
    if (!history.length) {
      facts.price.replaceChildren('없음');
      prices.replaceChildren(h('p', { class: 'wait' }, '공시된 가격이 없습니다. 도로나 국공유지는 공시지가가 없을 수 있습니다.'));
      return;
    }
    const [top] = history;
    facts.price.replaceChildren(...priceCell(top));
    prices.replaceChildren(
      h('table', null,
        h('thead', null, h('tr', null, ...['기준연도', '㎡당', '전년 대비'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', null, ...history.slice(0, 10).map((p) => h('tr', null,
          h('td', null, `${p.year}년`),
          h('td', null, won(p.price)),
          h('td', null, p.change == null ? '–' : `${p.change > 0 ? '+' : ''}${p.change.toFixed(1)}%`))))));
  });
}

async function section(live, box, load) {
  box.replaceChildren(h('p', { class: 'wait' }, '불러오는 중'));
  try {
    await load();
  } catch (e) {
    if (!live()) return;
    box.replaceChildren(h('p', { class: 'fail' }, `${e.message} `,
      h('button', { type: 'button', onclick: () => section(live, box, load) }, '다시 시도')));
  }
}

const latest = (records) =>
  [...records].sort((a, b) => String(b.stdrYear ?? '').localeCompare(String(a.stdrYear ?? '')))[0];

function rows(pairs) {
  const shown = pairs.filter(([, v]) => v);
  return h('dl', { class: 'rows' }, ...shown.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))));
}

function renderUses(box, { plan, other, extra = [] }, note) {
  if (!plan.length && !other.length) {
    box.replaceChildren(h('p', { class: 'wait' }, '지정된 지역·지구를 찾지 못했습니다. 토지이음 원문에서 다시 확인하세요.'));
    return;
  }
  const list = (title, items) => items.length > 0 && [
    h('h3', null, title),
    h('ul', { class: 'uses' }, ...items.map((u) => h('li', { 'data-zone': zoneFamily(u.name) || null },
      u.about
        ? h('details', null, h('summary', null, u.name), h('p', null, u.about, u.basis && h('small', null, u.basis)))
        : h('span', null, u.name),
      u.relation && h('span', { class: u.relation === '포함' ? 'rel' : 'rel off' }, u.relation)))),
  ];
  box.replaceChildren(...[
    list('국토의 계획 및 이용에 관한 법률', plan),
    list('다른 법령 등', other),
    list('토지거래허가 등 그 밖의 사항', extra.map((name) => ({ name }))),
    note && h('p', { class: 'warn lines' }, note),
  ].flat().filter(Boolean));
}

/** 확인도면과 범례. 화면에 보일 때 받고, 범례 색은 시·군·구별로 저장해 다시 받지 않는다 */
function renderDrawing(box, drawing, pnu, live) {
  box.hidden = !drawing;
  if (!drawing) return;
  const pic = h('div');
  const icons = drawing.legend.map(() => h('img', { alt: '', hidden: '' }));
  const loadIcon = async ({ name, image }, i) => {
    const id = `${pnu.slice(0, 5)} ${name}`;
    let src = store.get('legend', {})[id];
    if (!src && image) {
      src = await api.eum.image(image, live, 15000);
      store.set('legend', { ...store.get('legend', {}), [id]: src });
    }
    if (src) {
      icons[i].src = src;
      icons[i].hidden = false;
    }
  };
  box.replaceChildren(h('h2', null, '확인도면'), pic,
    h('ul', { class: 'legend' }, ...drawing.legend.map((l, i) => h('li', null, icons[i], l.name))));
  new IntersectionObserver(([entry], observer) => {
    if (!entry.isIntersecting) return;
    observer.disconnect();
    section(live, pic, async () => {
      const src = await api.eum.image(drawing.image, live, 20000);
      pic.replaceChildren(h('img', { class: 'drawing', src, alt: '토지이음 확인도면' }));
      drawing.legend.forEach((l, i) => loadIcon(l, i).catch(() => {}));
    });
  }).observe(box);
}

/** 펼칠 때 한 번만 불러오는 접이식 항목. 실패하면 다시 펼쳐 재시도한다 */
function lazy(summary, load) {
  const box = h('div');
  const el = h('details', null, h('summary', null, summary), box);
  let done = false;
  el.addEventListener('toggle', async () => {
    if (!el.open || done) return;
    done = true;
    box.replaceChildren(h('p', { class: 'wait' }, '불러오는 중'));
    try {
      box.replaceChildren(...await load());
    } catch (e) {
      done = false;
      box.replaceChildren(h('p', { class: 'fail' }, `${e.message} 접었다 펼치면 다시 불러옵니다.`));
    }
  });
  return el;
}

const lawItems = (laws) => laws.map((l) => lazy([l.name, l.about && h('small', null, l.about)].filter(Boolean), async () => {
  const { lines, link } = await api.eum.law(l.args);
  return [
    h('div', { class: 'law' }, ...(lines.length ? lines : ['본문이 없습니다.']).map((t) => h('p', null, t))),
    link && h('a', { class: 'lawlink', href: link, target: '_blank', rel: 'noopener' }, '국가법령정보센터에서 보기'),
  ].filter(Boolean);
}));

const MARKS = { ok: '가능', cond: '조건 확인', no: '불가' };

/** 시설별 건축 가능 여부. 표가 커서 펼칠 때 받는다 */
function renderFacilities(box, page, pnu) {
  box.hidden = !page.tableForm?.sUcodeListExt;
  if (box.hidden) return;
  box.replaceChildren(
    h('h2', null, '지을 수 있는 시설'),
    h('div', { class: 'laws' }, lazy('시설별 건축 가능 여부', async () => {
      const { zones, groups } = await api.eum.facilities(pnu, page.tableForm);
      if (!groups.length) return [h('p', { class: 'wait' }, '토지이음에 이 필지의 시설 표가 없습니다.')];
      const list = h('div');
      const item = (f) => lazy([
        h('span', { class: 'fname' }, f.name),
        ...f.marks.map((m) => h('span', { class: `mark ${m}` }, MARKS[m] ?? '확인 필요')),
      ], async () => facilityDetail(await api.eum.facility(pnu, page.codes, f.codes)));
      const draw = (word) => {
        const hits = word ? groups.flatMap((g) => (g.name.includes(word) ? g.items : g.items.filter((f) => f.name.includes(word)))) : [];
        list.replaceChildren(...(word
          ? hits.length ? hits.map(item) : [h('p', { class: 'wait' }, '표에 없는 시설입니다.')]
          : groups.map((g) => lazy([g.name, h('small', null, `${g.items.length}건`)], async () => g.items.map(item)))));
      };
      draw('');
      return [
        h('input', {
          type: 'search', class: 'find', placeholder: '시설 이름 (예: 오피스텔)', 'aria-label': '시설 이름으로 찾기',
          oninput: (e) => draw(e.target.value.trim()),
        }),
        zones.length > 1 && h('p', { class: 'note' }, `표시 순서: ${zones.join(' · ')}`),
        list,
        h('p', { class: 'note' }, '국토계획법에 따른 지역·지구 기준입니다. "조건 확인"은 규모나 도로 폭 같은 조건에 따라 지을 수도, 못 지을 수도 있다는 뜻입니다. 시설을 누르면 판정과 조건이 나옵니다.'),
      ].filter(Boolean);
    })),
  );
}

const facilityDetail = ({ found, silent }) => [
  ...found.map((r) => h('div', { class: 'law' },
    h('p', null, h('b', null, `${r.zone}: ${r.result}`)),
    r.terms.length > 0 && h('p', null, `조건·제한·예외: ${r.terms.join(' ')}`),
    r.about && h('p', null, h('small', null, `시설 기준: ${r.about}`)))),
  silent.length > 0 && h('p', { class: 'note' },
    `토지이음 분석표에 언급이 없는 지역·지구: ${silent.join(', ')}. 규제가 없다는 뜻은 아니니 관할 구청에 확인하세요.`),
].filter(Boolean);

/** 지역·지구별 행위제한 법령. 조문 본문은 펼칠 때 받는다 */
function renderLaws(box, page, pnu) {
  box.hidden = !page.laws.length;
  if (box.hidden) return;
  box.replaceChildren(
    h('h2', null, '행위제한 법령'),
    h('div', { class: 'laws' },
      ...page.laws.map((g) => h('details', null, h('summary', null, g.zone, h('small', null, `${g.laws.length}건`)), h('div', null, ...lawItems(g.laws)))),
      lazy('건축선·도로 조건', async () => {
        const groups = await api.eum.roads(pnu, page.codes);
        return groups.length
          ? groups.flatMap((g) => [h('h3', null, g.zone), ...lawItems(g.laws)])
          : [h('p', { class: 'wait' }, '해당 법령이 없습니다.')];
      })),
  );
}

function renderLimits(box, lim, { estimated, ratios, heights }) {
  if (!lim.zones.length) {
    box.replaceChildren(h('p', { class: 'wait' }, '용도지역을 확인할 수 없어 계산하지 않았습니다.'));
    return;
  }
  const [z] = lim.zones;
  const value = (main, sub) => h('dd', null, main, h('small', null, sub));
  const row = (label, dd) => h('div', null, h('dt', null, label), dd);
  const local = lim.zones.every((x) => x.local);
  const legal = (x) => x.local && `법정 상한: 건폐율 ${percent(x.legal.bcr)}, 용적률 ${percent(x.legal.far)}`;
  const content = lim.zones.length === 1
    ? [row('건폐율', value(`${percent(z.bcr)} 이하`, `건축면적 최대 ${sqm(lim.footprint)}`)),
       row('용적률', value(`${percent(z.far)} 이하`, `용적률 산정 연면적 최대 ${sqm(lim.floorArea)} (${pyeong(lim.floorArea)})`))]
    : lim.zones.map((x) => row(x.name, value(`건폐율 ${percent(x.bcr)} · 용적률 ${percent(x.far)}`, '이하')));
  box.replaceChildren(...[
    h('dl', { class: 'rows' }, ...content),
    lim.greenbelt && h('p', { class: 'warn' }, '개발제한구역이라 별도 행위제한이 적용됩니다. 위 수치대로 지을 수 없을 수 있습니다.'),
    lim.districtPlan && h('p', { class: 'warn' }, '지구단위계획구역입니다. 해당 지구단위계획의 건폐율·용적률이 따로 정해져 있는지 확인하세요.'),
    lim.zones.length > 1 && h('p', { class: 'warn' }, '용도지역이 둘 이상 걸쳐 있어 면적별 계산이 필요합니다.'),
    estimated && h('p', { class: 'warn' }, '토지대장 면적이 없어 도면상 면적으로 계산했습니다.'),
    ...lim.zones.flatMap((x) => x.extra ?? []).map((t) => h('p', { class: 'warn' }, `조건에 따라 값이 다릅니다. ${t}`)),
    h('p', { class: 'note' }, local
      ? `시·군 도시계획조례 기준입니다${ratios?.date ? ` (${ratios.date})` : ''}. ${lim.zones.length === 1 ? `${legal(z)}.` : ''}`
      : `${ratios?.failed ? '조례 값을 받지 못해 ' : ''}국토계획법 시행령의 법정 상한입니다. 실제 한도는 시·군 도시계획조례에서 더 낮게 정한 경우가 많습니다.`),
    ...renderHeights(heights),
  ].filter(Boolean));
}

function renderHeights(heights) {
  if (!heights) return [];
  if (heights.failed) return [h('p', { class: 'warn' }, '층수·높이 제한을 받지 못했습니다. 토지이음 원문에서 확인하세요.')];
  const { north, laws, date } = heights;
  if (!north.length && !laws.length) return [];
  return [
    h('h3', null, '층수·높이 제한'),
    north.length > 0 && h('table', { class: 'north' },
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, '건축물 각 부분의 높이'), h('th', { scope: 'col' }, '정북 인접대지경계선에서'))),
      h('tbody', null, ...north.map((n) => h('tr', null, h('td', null, n.height), h('td', null, `${n.setback} 이상`))))),
    h('div', { class: 'laws' }, ...laws.map((g) => h('details', null, h('summary', null, g.zone, h('small', null, `${g.laws.length}건`)), h('div', null, ...lawItems(g.laws))))),
    date && h('p', { class: 'note' }, `법령 기준일 ${date}`),
  ];
}

// ---------- 저장·공유 ----------
const saved = () => (demo ? [] : store.get('saved', []));
const isSaved = (pnu) => saved().some((s) => s.pnu === pnu);

function toggleSaved({ currentTarget: btn }) {
  if (demo) return toast('예시 필지는 저장되지 않습니다.');
  const { pnu, title, region } = current;
  const on = !isSaved(pnu);
  const next = on ? [{ pnu, title, region }, ...saved()] : saved().filter((s) => s.pnu !== pnu);
  if (!store.set('saved', next)) return toast('이 브라우저에서는 저장할 수 없습니다.');
  btn.setAttribute('aria-pressed', String(on));
  btn.textContent = on ? '저장됨' : '저장';
}

async function share() {
  const url = location.protocol.startsWith('http') ? location.href : eumUrl(current.pnu);
  const text = `${current.region} ${current.title}`.trim();
  try {
    if (navigator.share) await navigator.share({ title: text, text, url });
    else {
      await navigator.clipboard.writeText(`${text}\n${url}`);
      toast('주소와 링크를 복사했습니다.');
    }
  } catch (e) {
    if (e.name !== 'AbortError') toast('공유하지 못했습니다.');
  }
}

// ---------- 검색 ----------
let searchRun = 0;
function closeResults() {
  searchRun++;
  $('results').hidden = true;
}

function resultButton(kind, title, sub, onclick) {
  return h('button', { type: 'button', onclick }, h('span', { class: 'kind' }, kind), h('span', null, title), sub && h('small', null, sub));
}

function openPnu(pnu) {
  closeResults();
  $('q').blur();
  return pick(() => api.parcelByPnu(pnu));
}

function showSaved() {
  const list = saved();
  if ($('q').value.trim() || !list.length) return;
  $('results').replaceChildren(h('h2', null, '저장한 필지'),
    ...list.map((s) => resultButton('저장', s.title, s.region, () => openPnu(s.pnu))));
  $('results').hidden = false;
}

$('q').addEventListener('focus', showSaved);
$('q').addEventListener('input', () => {
  closeResults();
  showSaved();
});

$('search').addEventListener('submit', async (e) => {
  e.preventDefault();
  const query = $('q').value.trim();
  if (!query) return showSaved();
  if (!api) return openSetup();
  if (parsePnu(query)) return openPnu(query);
  const run = ++searchRun;
  $('results').replaceChildren(h('p', null, '찾는 중'));
  $('results').hidden = false;
  let found;
  try {
    found = await api.search(query);
  } catch (err) {
    if (run === searchRun) $('results').replaceChildren(h('p', null, err.message));
    return;
  }
  if (run !== searchRun) return;
  $('q').blur();
  if (!found.length) {
    $('results').replaceChildren(h('p', null, demo
      ? '예시 화면에서는 "가상동"으로 찾아보세요.'
      : '찾은 주소가 없습니다. "역삼동 737"처럼 동 이름과 지번을 함께 넣어 보세요.'));
    return;
  }
  $('results').replaceChildren(...found.map((r) => resultButton(r.kind, r.title, r.sub, () => {
    closeResults();
    pick(async () => (r.pnu && (await api.parcelByPnu(r.pnu))) || api.parcelAt(r.point));
  })));
});

// ---------- 지도 도구 ----------
$('base').addEventListener('click', () => {
  $('base').setAttribute('aria-pressed', String($('base').getAttribute('aria-pressed') !== 'true'));
  setTiles();
  loadLots();
});

$('locate').addEventListener('click', () => {
  if (!navigator.geolocation) return toast('이 브라우저에서는 위치를 쓸 수 없습니다.');
  if (demo) return toast('예시 화면에서는 위치를 쓰지 않습니다.');
  toast('현재 위치를 찾는 중');
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      $('toast').hidden = true;
      const point = [coords.longitude, coords.latitude];
      map.setView([coords.latitude, coords.longitude], 18);
      pick(() => api.parcelAt(point), { fit: false });
    },
    () => toast('위치를 가져오지 못했습니다. 휴대폰 설정에서 위치 권한을 확인해 주세요.'),
    { enableHighAccuracy: true, timeout: 12000 },
  );
});

// ---------- 정보창 펼치기 ----------
const sheet = $('sheet');
function expand(open) {
  sheet.classList.toggle('open', open);
  sheet.style.removeProperty('--h');
  $('grip').setAttribute('aria-expanded', String(open));
  $('grip').setAttribute('aria-label', open ? '필지 정보 접기' : '필지 정보 펼치기');
  if (!open) $('body').scrollTop = 0;
}

let drag = null;
function dragStart(e) {
  if (wide.matches || e.button > 0) return;
  // 접힌 상태에서는 정보창 어디를 밀어도 펼쳐지고, 펼친 뒤에는 손잡이로 접는다
  if (e.currentTarget === $('body') && sheet.classList.contains('open')) return;
  drag = { y: e.clientY, h: sheet.offsetHeight, moved: false, grip: e.currentTarget === $('grip') };
}
addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dy = drag.y - e.clientY;
  if (!drag.moved && Math.abs(dy) < 6) return;
  drag.moved = true;
  sheet.classList.add('drag');
  sheet.style.setProperty('--h', `${Math.max(160, Math.min(innerHeight - 84, drag.h + dy))}px`);
});
function dragEnd(e) {
  if (!drag) return;
  const { moved, y, grip } = drag;
  drag = null;
  sheet.classList.remove('drag');
  if (moved) {
    expand(e.type === 'pointercancel' ? sheet.classList.contains('open') : y > e.clientY);
    swallowClick = true;
    setTimeout(() => (swallowClick = false), 0);
  } else if (grip) sheet.style.removeProperty('--h');
}
let swallowClick = false;
sheet.addEventListener('click', (e) => {
  if (swallowClick) {
    e.preventDefault();
    e.stopPropagation();
  }
}, true);
$('grip').addEventListener('pointerdown', dragStart);
$('body').addEventListener('pointerdown', dragStart);
addEventListener('pointerup', dragEnd);
addEventListener('pointercancel', dragEnd);
$('grip').addEventListener('click', () => expand(!sheet.classList.contains('open')));

// ---------- 설정 ----------
const formConfig = () => ({ key: $('key').value.trim(), domain: hostOf($('domain').value) });

function openSetup() {
  $('checks').replaceChildren();
  const cfg = store.get('config', {});
  $('domain').value = cfg.domain ?? location.host;
  $('key').value = cfg.key ?? '';
  $('setup-error').hidden = true;
  if (!$('setup').open) $('setup').showModal();
}
document.querySelectorAll('[data-open-setup]').forEach((b) => b.addEventListener('click', openSetup));

$('setup-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const cfg = formConfig();
  const button = e.submitter ?? $('setup-form').querySelector('.primary');
  button.disabled = true;
  button.textContent = '키를 확인하는 중';
  try {
    // 서울시청 앞 필지를 한 번 조회해 키가 실제로 동작하는지 확인한 뒤 저장한다
    await createApi(cfg).parcelAt([126.978, 37.5663]);
    const kept = store.set('config', cfg);
    $('setup').close();
    start(cfg);
    if (!kept) toast('이 화면에서는 키를 저장할 수 없어 다음에 다시 넣어야 합니다.');
  } catch (err) {
    $('setup-error').textContent = err.message;
    $('setup-error').hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = '저장하고 시작';
  }
});

$('run-check').addEventListener('click', async () => {
  if (!$('setup-form').reportValidity()) return;
  const target = createApi(formConfig());
  $('run-check').disabled = true;
  await Promise.all(CHECKS.map(async ([label, load, usable], i) => {
    const result = h('span', null, '확인 중');
    if (!i) $('checks').replaceChildren();
    $('checks').append(h('li', null, h('span', null, label), result));
    try {
      const good = usable(await load(target));
      result.textContent = good ? '정상' : '응답은 왔지만 내용이 비어 있음';
      result.classList.toggle('bad', !good);
    } catch (e) {
      result.textContent = `실패 (${e.code ?? e.message})`;
      result.classList.add('bad');
    }
  }));
  $('run-check').disabled = false;
});

$('try-demo').addEventListener('click', () => {
  $('setup').close();
  startDemo();
});

// ---------- 시작 ----------
function reset() {
  current = null;
  pickRun++;
  picked.clearLayers();
  sheet.hidden = true;
  expand(false);
  document.body.classList.toggle('demo', demo);
  $('demo-flag').hidden = !demo;
  setTiles();
}

function start(cfg) {
  if (demo) setUrl(location.pathname);
  demo = false;
  api = createApi(cfg);
  reset();
  const [lat, lng, zoom] = store.get('view', [37.5663, 126.978, 17]);
  map.setView([lat, lng], zoom);
  const pnu = location.hash.slice(1);
  if (parsePnu(pnu)) openPnu(pnu);
}

function startDemo() {
  demo = true;
  api = demoApi;
  reset();
  map.setView(DEMO_CENTER, 18);
  openPnu(DEMO_PNU);
}

const config = store.get('config', null);
if (location.search === '?demo') startDemo();
else if (config?.key) start(config);
else {
  map.setView([37.5663, 126.978], 17);
  openSetup();
}

// 앱이 열린 채로 공유 링크를 눌렀을 때
addEventListener('hashchange', () => {
  const pnu = location.hash.slice(1);
  if (api && parsePnu(pnu) && pnu !== current?.pnu) openPnu(pnu);
});

if (location.protocol.startsWith('http') && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
