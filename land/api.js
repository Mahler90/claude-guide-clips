// 브이월드(국토교통부) 오픈API 클라이언트.
// 서버 없이 브라우저에서 바로 호출하므로 JSONP(callback)를 쓴다.
import { eum } from './eum.js';
import { errorMessage, errorOf, hostOf, normalizeQuery, recordsOf, samplePoints } from './lib.js';

const BASE = 'https://api.vworld.kr';
let seq = 0;

export class ApiError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

function jsonp(path, params, timeout = 12000) {
  return new Promise((resolve, reject) => {
    const name = `__vw${++seq}`;
    const script = document.createElement('script');
    const done = (fn, value) => {
      clearTimeout(timer);
      script.remove();
      // 늦게 도착한 응답이 오류를 내지 않도록 빈 함수로 남겨 둔다
      window[name] = () => {};
      fn(value);
    };
    const timer = setTimeout(
      () => done(reject, new ApiError('응답이 늦어 중단했습니다. 통신 상태를 확인하고 다시 시도해 주세요.', 'TIMEOUT')),
      timeout,
    );
    window[name] = (data) => done(resolve, data);
    script.onerror = () =>
      done(reject, new ApiError('브이월드에 연결하지 못했습니다. 통신 상태를 확인해 주세요.', 'NETWORK'));
    script.onload = () =>
      done(reject, new ApiError('브이월드 응답을 읽지 못했습니다. 인증키와 서비스 URL을 확인해 주세요.', 'FORMAT'));
    script.src = `${BASE}${path}?${new URLSearchParams({ ...params, format: 'json', callback: name })}`;
    document.head.append(script);
  });
}

// 점검용 실제 필지: 서울특별시 강남구 역삼동 737
const SAMPLE = '1168010100107370000';
const SAMPLE_POINT = [127.0364, 37.5001];

// 지도 자료(2D데이터 API)의 용도지역: 도시, 관리, 농림, 자연환경보전
const ZONE_LAYERS = ['LT_C_UQ111', 'LT_C_UQ112', 'LT_C_UQ113', 'LT_C_UQ114'];
// 지구·구역. 코드 앞 글자(UQ = 국토계획법)는 토지이용계획의 분류를 따른다
const DISTRICT_LAYERS = [
  ['LT_C_UPISUQ161', '지구단위계획구역', 'UQ'],
  ['LT_C_UQ121', '경관지구', 'UQ'],
  ['LT_C_UQ123', '고도지구', 'UQ'],
  ['LT_C_UQ124', '방화지구', 'UQ'],
  ['LT_C_UQ125', '방재지구', 'UQ'],
  ['LT_C_UQ126', '보호지구', 'UQ'],
  ['LT_C_UQ128', '취락지구', 'UQ'],
  ['LT_C_UQ129', '개발진흥지구', 'UQ'],
  ['LT_C_UQ130', '특정용도제한지구', 'UQ'],
  ['LT_C_UQ162', '도시자연공원구역', 'UQ'],
  ['LT_C_UD801', '개발제한구역', 'UD'],
];
const has = (field) => (rows) => rows.some((r) => r[field]);

/** 설정 화면의 '연결 점검' 항목: [이름, 호출, 쓸 수 있는 응답인지] */
export const CHECKS = [
  ['주소 검색', (api) => api.search('역삼동 737'), (rows) => rows.length > 0],
  ['필지 경계', (api) => api.parcelByPnu(SAMPLE), (f) => f?.properties?.pnu === SAMPLE && !!f.geometry],
  ['용도지역', (api) => api.zonesAt(SAMPLE_POINT), (names) => names.length > 0],
  ['토지이음', (api) => api.eum.page(SAMPLE), (page) => page.plan.length > 0],
  ['토지대장', (api) => api.ledger(SAMPLE), has('lndpclAr')],
  ['지역·지구 전체', (api) => api.uses(SAMPLE), has('prposAreaDstrcCodeNm')],
  ['토지 특성', (api) => api.traits(SAMPLE), has('roadSideCodeNm')],
  ['공시지가 이력', (api) => api.prices(SAMPLE), has('pblntfPclnd')],
  ['배경지도', (api) => loadImage(api.tile('Base', 'png').replace('{z}/{y}/{x}', '17/50776/111756')), Boolean],
];

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(true);
    img.onerror = () => reject(new ApiError('지도 이미지를 받지 못했습니다.', 'TILE'));
    img.src = src;
  });
}

export function createApi({ key, domain: registered }) {
  const domain = hostOf(registered);
  let keyWorks = false; // 지도·검색 조회가 한 번이라도 성공하면 키 자체는 맞는 것이다

  const call = async (path, params) => {
    const json = await jsonp(path, { ...params, key, domain });
    const err = errorOf(json);
    if (err) {
      const unregistered = keyWorks && path.startsWith('/ned/') && /KEY/.test(err.code);
      throw new ApiError(
        unregistered ? '인증키에 국가중점 API 활용신청이 되어 있는지 브이월드에서 확인해 주세요.' : errorMessage(err),
        err.code,
      );
    }
    keyWorks ||= path.startsWith('/req/');
    return json;
  };

  const features = async (params) => {
    const json = await call('/req/data', {
      service: 'data',
      version: '2.0',
      request: 'GetFeature',
      data: 'LP_PA_CBND_BUBUN',
      crs: 'EPSG:4326',
      ...params,
    });
    return json?.response?.result?.featureCollection?.features ?? [];
  };

  // 한 점에 걸린 지도 자료의 이름들. 이름이 빈 항목이 먼저 오는 경우가 있어 여러 건을 받아 거른다
  const namesAt = async (layer, [x, y], label) => {
    const found = await features({ data: layer, geomFilter: `POINT(${x} ${y})`, geometry: false, size: 5 });
    return [...new Set(found.map(({ properties: p }) => p?.dgm_nm || p?.uname || label).filter(Boolean))];
  };

  // 도시지역이 아니면 관리·농림·자연환경보전 순으로 찾는다
  const zonesAt = async (point) => {
    for (const layer of ZONE_LAYERS) {
      const names = await namesAt(layer, point);
      if (names.length) return names;
    }
    return [];
  };

  // 주소 한 건을 좌표로. 검색 결과가 없을 때 쓴다
  const geocode = async (address, type) => {
    const json = await call('/req/address', {
      service: 'address', request: 'getcoord', version: '2.0', crs: 'epsg:4326', refine: true, simple: false, address, type,
    });
    const { refined, result } = json?.response ?? {};
    if (!result?.point) return [];
    const kind = type === 'road' ? '도로명' : '지번';
    const pnu = refined?.structure?.level4LC;
    return [{
      kind,
      title: refined?.text || address,
      sub: '비슷한 주소로 찾음',
      pnu: type === 'parcel' && /^\d{19}$/.test(pnu) ? pnu : null,
      point: [Number(result.point.x), Number(result.point.y)],
    }];
  };

  const search = async (query, type, category) => {
    const json = await call('/req/search', {
      service: 'search',
      request: 'search',
      version: '2.0',
      crs: 'EPSG:4326',
      size: 8,
      page: 1,
      query,
      type,
      ...(category && { category }),
    });
    const kind = { parcel: '지번', road: '도로명' }[category] ?? '장소';
    return (json?.response?.result?.items ?? []).map((it) => {
      const a = it.address ?? {};
      const main = category ? a[category] : it.title;
      return {
        kind,
        title: main || a.parcel || a.road || '',
        sub: category === 'parcel' ? a.road || a.bldnm || '' : a.parcel || a.road || '',
        pnu: category === 'parcel' && /^\d{19}$/.test(it.id) ? it.id : null,
        point: [Number(it.point?.x), Number(it.point?.y)],
      };
    });
  };

  const land = (name) => async (pnu) =>
    recordsOf(await call(`/ned/data/${name}`, { pnu, numOfRows: 100, pageNo: 1 }));

  return {
    tile: (layer, ext) => `${BASE}/req/wmts/1.0.0/${encodeURIComponent(key)}/${layer}/{z}/{y}/{x}.${ext}`,

    async search(input) {
      const query = normalizeQuery(input);
      const all = await Promise.allSettled([
        search(query, 'address', 'parcel'),
        search(query, 'address', 'road'),
        search(query, 'place'),
      ]);
      const ok = all.filter((r) => r.status === 'fulfilled');
      if (!ok.length) throw all[0].reason;
      let found = ok.flatMap((r) => r.value);
      for (const type of ['parcel', 'road']) {
        if (!found.length && /\d/.test(query)) found = await geocode(query, type);
      }
      return found.filter((r) => r.title && r.point.every(Number.isFinite));
    },

    parcelByPnu: async (pnu) => (await features({ attrFilter: `pnu:=:${pnu}` }))[0] ?? null,
    parcelAt: async ([x, y]) => (await features({ geomFilter: `POINT(${x} ${y})` }))[0] ?? null,
    parcelsIn: ([w, s, e, n]) => features({ geomFilter: `BOX(${w},${s},${e},${n})`, size: 1000 }),

    eum,
    zonesAt,

    /**
     * 지도 자료로 확인한 용도지역(여러 표본점)과 주요 지구·구역(안쪽 한 점).
     * records 는 uses() 와 같은 모양, failed 는 응답을 못 받은 지구·구역 이름이다.
     */
    async mapUses(geometry) {
      const points = samplePoints(geometry);
      const failed = [];
      const [zones, districts] = await Promise.all([
        Promise.all(points.map(zonesAt)),
        Promise.all(DISTRICT_LAYERS.map(async ([layer, label, code]) => {
          const names = await namesAt(layer, points[0], label).catch(() => (failed.push(label), []));
          return names.map((name) => [code, name === label ? name : `${label}(${name})`]);
        })),
      ]);
      const count = new Map();
      zones.flat().forEach((name) => count.set(name, (count.get(name) ?? 0) + 1));
      const record = (code, name, relation) =>
        ({ prposAreaDstrcCode: code, prposAreaDstrcCodeNm: name, cnflcAtNm: relation });
      const records = [
        ...[...count].map(([name, n]) => record('UQ', name, count.size > 1 && n < points.length ? '일부' : '')),
        ...districts.flat().map(([code, name]) => record(code, name, '')),
      ];
      return { records, failed };
    },

    ledger: land('ladfrlList'),
    uses: land('getLandUseAttr'),
    traits: land('getLandCharacteristics'),
    prices: land('getIndvdLandPriceAttr'),
  };
}
