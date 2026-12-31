// 화면·네트워크와 무관한 순수 함수 모음 (test/lib.test.js 에서 검증)

export const PYEONG = 3.305785;

/** 국토계획법 시행령 제84조(건폐율)·제85조(용적률)의 용도지역별 법정 상한(%) */
export const ZONING = {
  제1종전용주거지역: [50, 100],
  제2종전용주거지역: [50, 150],
  제1종일반주거지역: [60, 200],
  제2종일반주거지역: [60, 250],
  제3종일반주거지역: [50, 300],
  준주거지역: [70, 500],
  중심상업지역: [90, 1500],
  일반상업지역: [80, 1300],
  근린상업지역: [70, 900],
  유통상업지역: [80, 1100],
  전용공업지역: [70, 300],
  일반공업지역: [70, 350],
  준공업지역: [70, 400],
  보전녹지지역: [20, 80],
  생산녹지지역: [20, 100],
  자연녹지지역: [20, 100],
  보전관리지역: [20, 80],
  생산관리지역: [20, 80],
  계획관리지역: [40, 100],
  농림지역: [20, 80],
  자연환경보전지역: [20, 80],
};

/** "제2종일반주거지역(7층이하)"처럼 괄호 설명이 붙은 이름에서 용도지역 이름만 남긴다 */
const baseName = (name) => name.replace(/\s*\(.*$/, '');

/** 도시계획 도면의 관례 색 계열 */
export function zoneFamily(label) {
  const name = baseName(label);
  if (/주거지역$/.test(name)) return 'res';
  if (/상업지역$/.test(name)) return 'com';
  if (/공업지역$/.test(name)) return 'ind';
  if (/녹지지역$/.test(name)) return 'grn';
  if (/(관리지역|농림지역|자연환경보전지역)$/.test(name)) return 'mng';
  return '';
}

/** PNU 19자리 = 법정동코드 10 + 대장구분 1(1 토지, 2 임야) + 본번 4 + 부번 4 */
export function parsePnu(pnu) {
  const m = /^(\d{10})(\d)(\d{4})(\d{4})$/.exec(String(pnu ?? ''));
  if (!m) return null;
  const [, dong, kind, main, sub] = m;
  const lot = `${kind === '2' ? '산 ' : ''}${+main}${+sub ? `-${+sub}` : ''}`;
  return { dong, kind, main, sub, lot };
}

/** "서울특별시 강남구 역삼동 737" → 제목 "역삼동 737", 상위주소 "서울특별시 강남구" */
export function splitAddress(addr, pnu) {
  const lot = parsePnu(pnu)?.lot ?? '';
  const region = String(addr ?? '')
    .trim()
    .replace(/\s*(산\s*)?\d+(-\d+)?\s*(번지)?$/, '');
  const parts = region.split(/\s+/).filter(Boolean);
  const dong = parts.pop() ?? '';
  return { title: `${dong} ${lot}`.trim() || '이름 없는 필지', region: parts.join(' ') };
}

/** 브이월드의 domain 값은 https:// 나 경로 없이 주소만 넘긴다 */
export const hostOf = (url) => String(url ?? '').trim().replace(/^[a-z]+:\/\//i, '').replace(/[/?#].*$/, '');

/** 전각 숫자·대시, "역삼동737", "1359번지 8호" 같은 입력을 브이월드가 찾는 모양으로 */
export function normalizeQuery(q) {
  return String(q ?? '')
    .normalize('NFKC')
    .replace(/[‐-―−]/g, '-')
    .replace(/(\d+)\s*(?:의|번지\s*)\s*(\d+)(?:\s*호)?(?![\d층동])/, '$1-$2')
    .replace(/(\d)\s*-\s*(\d)/g, '$1-$2')
    .replace(/([동리가로길])(\d+(?:-\d+)?)(?=$|\s)/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}

const JIMOK = {
  전: '전', 답: '답', 과: '과수원', 목: '목장용지', 임: '임야', 광: '광천지', 염: '염전', 대: '대', 장: '공장용지',
  학: '학교용지', 차: '주차장', 주: '주유소용지', 창: '창고용지', 도: '도로', 철: '철도용지', 제: '제방', 천: '하천',
  구: '구거', 유: '유지', 양: '양어장', 수: '수도용지', 공: '공원', 체: '체육용지', 원: '유원지', 종: '종교용지',
  사: '사적지', 묘: '묘지', 잡: '잡종지',
};

/** 필지 경계 응답에 함께 오는 지목("737 대"의 끝 글자)과 공시지가 */
export function parcelFacts({ properties: p = {} }) {
  const price = toNumber(p.jiga);
  return {
    jimok: JIMOK[String(p.jibun ?? '').trim().slice(-1)] ?? '',
    price: price && { price, year: String(p.gosi_year ?? '') },
  };
}

/** 괄호 밖의 쉼표에서만 나눈다: "가구역(기간: 1, 2),건축선" → ["가구역(기간: 1, 2)", "건축선"] */
export function splitTop(text) {
  const out = [''];
  let depth = 0;
  for (const ch of String(text ?? '')) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && !depth) out.push('');
    else out[out.length - 1] += ch;
  }
  return out.map((s) => s.trim()).filter(Boolean);
}

export function eumUrl(pnu) {
  const q = new URLSearchParams({ isNoScr: 'script', mode: 'search', s_type: '1', pnu });
  return `https://www.eum.go.kr/web/ar/lu/luLandDet.jsp?${q}`;
}

/** 국가중점데이터 응답은 서비스마다 감싸는 이름이 달라, pnu를 가진 레코드 목록을 직접 찾는다 */
export function recordsOf(json) {
  if (!json || typeof json !== 'object') return [];
  if (Array.isArray(json)) return json.filter((r) => r && typeof r === 'object' && 'pnu' in r);
  if ('pnu' in json) return [json];
  for (const v of Object.values(json)) {
    const found = recordsOf(v);
    if (found.length) return found;
  }
  return [];
}

/** 응답 속 오류 코드. 정상·결과 없음이면 null */
export function errorOf(json) {
  const r = json?.response;
  if (r?.status === 'ERROR') return { code: r.error?.code ?? 'ERROR', text: r.error?.text ?? '' };
  if (r?.status) return null;
  for (const v of Object.values(json ?? {})) {
    if (!v || typeof v !== 'object') continue;
    const code = v.resultCode ?? v.error?.code;
    if (code && !/^(0+|OK|NORMAL.*|INFO-?000|NOT_FOUND|NODATA.*)$/i.test(code)) {
      return { code, text: v.resultMsg ?? v.error?.text ?? '' };
    }
  }
  return null;
}

export function errorMessage({ code, text }) {
  if (/INCORRECT_KEY/.test(code)) {
    return '인증키와 서비스 URL이 맞지 않습니다. 브이월드에 등록한 서비스 URL을 설정에서 확인해 주세요.';
  }
  if (/KEY/.test(code)) return '인증키를 사용할 수 없습니다. 키 값과 만료일을 확인해 주세요.';
  if (/LIMIT/.test(code)) return '오늘 조회 한도를 모두 썼습니다. 내일 다시 조회할 수 있습니다.';
  return text || `브이월드 오류 (${code})`;
}

export const toNumber = (v) => {
  const n = Number(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
};

const fmt = (n, digits = 0) => n.toLocaleString('ko-KR', { maximumFractionDigits: digits });
export const sqm = (n) => `${fmt(n, 1)}㎡`;
export const pyeong = (n) => `${fmt(n / PYEONG, 1)}평`;
export const percent = (n) => `${fmt(n)}%`;
export const won = (n) => `${fmt(n)}원`;

/** 지역·지구 레코드 → 국토계획법(코드 UQ…)과 다른 법령으로 분류 */
export function groupUses(records) {
  const seen = new Set();
  const groups = { plan: [], other: [] };
  for (const r of records) {
    const name = String(r.prposAreaDstrcCodeNm ?? '').trim();
    const relation = String(r.cnflcAtNm ?? '').trim();
    if (!name || seen.has(name + relation)) continue;
    seen.add(name + relation);
    const code = String(r.prposAreaDstrcCode ?? '');
    groups[/^UQ/.test(code) ? 'plan' : 'other'].push({ name, relation, code });
  }
  // 용도지역을 맨 앞에
  const rank = (u) => (baseName(u.name) in ZONING ? 0 : 1);
  groups.plan.sort((a, b) => rank(a) - rank(b));
  return groups;
}

/**
 * 필지에 걸친 용도지역의 건폐율·용적률 한도. '접합'은 경계만 맞닿은 것이라 제외한다.
 * 토지이음의 시·군 조례 값(ratios)이 있으면 그 값을, 없으면 시행령의 법정 상한을 쓴다.
 */
export function buildLimits(uses, area, ratios = []) {
  const all = [...uses.plan, ...uses.other].filter((u) => u.relation !== '접합');
  const names = [...new Set(all.map((u) => baseName(u.name)).filter((n) => n in ZONING))];
  const zones = names.map((name) => {
    const [bcr, far] = ZONING[name];
    const local = ratios.find((r) => baseName(r.name) === name && r.bcr.value && r.far.value);
    if (!local) return { name, bcr, far, local: false };
    // "800% 600% (서울도심)"처럼 조건부 값이 더 있으면 원문을 함께 보여준다
    const conditional = (t) => (/^[\d.,]*\s*%?$/.test(t) ? '' : t);
    const extra = [['건폐율', local.bcr.text], ['용적률', local.far.text]]
      .filter(([, t]) => conditional(t))
      .map(([label, t]) => `${label} ${t}`);
    return { name, bcr: local.bcr.value, far: local.far.value, legal: { bcr, far }, local: true, extra };
  });
  const has = (re) => all.some((u) => re.test(u.name));
  const single = zones.length === 1 && area ? zones[0] : null;
  return {
    zones,
    footprint: single ? (area * single.bcr) / 100 : null,
    floorArea: single ? (area * single.far) / 100 : null,
    districtPlan: has(/지구단위계획구역/),
    greenbelt: has(/개발제한구역/),
  };
}

/** 공시지가 레코드 → 최신 연도순, 전년 대비 증감률 포함 */
export function priceHistory(records) {
  const byYear = new Map();
  for (const r of records) {
    const price = toNumber(r.pblntfPclnd);
    const year = String(r.stdrYear ?? '');
    if (price && /^\d{4}$/.test(year)) byYear.set(year, price);
  }
  const rows = [...byYear].sort((a, b) => b[0].localeCompare(a[0]));
  return rows.map(([year, price]) => {
    const prev = byYear.get(String(+year - 1));
    return { year, price, change: prev ? ((price - prev) / prev) * 100 : null };
  });
}

export function polygonsOf(geometry) {
  if (geometry?.type === 'MultiPolygon') return geometry.coordinates;
  if (geometry?.type === 'Polygon') return [geometry.coordinates];
  return [];
}

function inRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function contains(geometry, point) {
  return polygonsOf(geometry).some(
    ([outer, ...holes]) => inRing(point, outer) && !holes.some((h) => inRing(point, h)),
  );
}

/** 가장 큰 조각의 안쪽 점. ㄱ자 필지나 구멍이 있어도 항상 필지 안에 찍힌다 */
export function interiorPoint(geometry) {
  let best = null;
  for (const rings of polygonsOf(geometry)) {
    const ys = rings[0].map((p) => p[1]);
    const [lo, hi] = [Math.min(...ys), Math.max(...ys)];
    const size = geometryArea({ type: 'Polygon', coordinates: rings });
    if (!(size > 0) || size <= (best?.size ?? 0)) continue;
    for (const t of [0.5, 0.37, 0.63]) {
      const y = lo + (hi - lo) * t;
      const xs = rings
        .flatMap((ring) => ring.slice(1).map((b, i) => [ring[i], b]))
        .filter(([a, b]) => a[1] > y !== b[1] > y)
        .map(([a, b]) => a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]))
        .sort((a, b) => a - b);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const width = xs[i + 1] - xs[i];
        if (best?.size !== size || width > best.width) best = { size, width, point: [(xs[i] + xs[i + 1]) / 2, y] };
      }
    }
  }
  return best?.point ?? null;
}

/** 용도지역이 걸쳐 있는지 볼 표본점: 안쪽 점 + 꼭짓점에서 안으로 2m 들어온 점 */
export function samplePoints(geometry, max = 7) {
  const center = interiorPoint(geometry);
  if (!center) return [];
  const corners = polygonsOf(geometry)
    .filter((rings) => geometryArea({ type: 'Polygon', coordinates: rings }) > 1)
    .flatMap(([outer]) => outer.slice(1));
  const step = Math.max(1, Math.ceil(corners.length / (max - 1)));
  const inner = corners.filter((_, i) => i % step === 0).map(([x, y]) => {
    const [dx, dy] = [center[0] - x, center[1] - y];
    const meters = Math.hypot(dx * 88500, dy * 111000) || 1;
    const k = Math.min(0.5, 2 / meters);
    return [x + dx * k, y + dy * k];
  });
  return [center, ...inner.filter((p) => contains(geometry, p))];
}

/** 경위도 폴리곤의 면적(㎡). 필지 크기에서는 평면 근사로 충분하다 */
export function geometryArea(geometry) {
  const ringArea = (ring) => {
    const [x0, y0] = ring[0];
    const ky = 111132.95 - 559.85 * Math.cos((2 * y0 * Math.PI) / 180);
    const phi = (y0 * Math.PI) / 180;
    const kx = 111412.88 * Math.cos(phi) - 93.5 * Math.cos(3 * phi);
    let s = 0;
    for (let i = 0; i < ring.length - 1; i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[i + 1];
      s += (ax - x0) * (by - y0) - (bx - x0) * (ay - y0);
    }
    return Math.abs(s * kx * ky) / 2;
  };
  return polygonsOf(geometry).reduce(
    (sum, [outer, ...holes]) => sum + ringArea(outer) - holes.reduce((h, r) => h + ringArea(r), 0),
    0,
  );
}
