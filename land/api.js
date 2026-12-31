// 브이월드(국토교통부) 오픈API 클라이언트.
// 서버 없이 브라우저에서 바로 호출하므로 JSONP(callback)를 쓴다.
import { errorMessage, errorOf, recordsOf } from './lib.js';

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
const has = (field) => (rows) => rows.some((r) => r[field]);

/** 설정 화면의 '연결 점검' 항목: [이름, 호출, 쓸 수 있는 응답인지] */
export const CHECKS = [
  ['주소 검색', (api) => api.search('역삼동 737'), (rows) => rows.length > 0],
  ['필지 경계', (api) => api.parcelByPnu(SAMPLE), (f) => f?.properties?.pnu === SAMPLE && !!f.geometry],
  ['토지대장', (api) => api.ledger(SAMPLE), has('lndpclAr')],
  ['지역·지구', (api) => api.uses(SAMPLE), has('prposAreaDstrcCodeNm')],
  ['토지 특성', (api) => api.traits(SAMPLE), has('roadSideCodeNm')],
  ['공시지가', (api) => api.prices(SAMPLE), has('pblntfPclnd')],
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

export function createApi({ key, domain }) {
  const call = async (path, params) => {
    const json = await jsonp(path, { ...params, key, domain });
    const err = errorOf(json);
    if (err) throw new ApiError(errorMessage(err), err.code);
    return json;
  };

  const features = async (params) => {
    const json = await call('/req/data', {
      service: 'data',
      request: 'GetFeature',
      data: 'LP_PA_CBND_BUBUN',
      crs: 'EPSG:4326',
      ...params,
    });
    return json?.response?.result?.featureCollection?.features ?? [];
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

    async search(query) {
      const all = await Promise.allSettled([
        search(query, 'address', 'parcel'),
        search(query, 'address', 'road'),
        search(query, 'place'),
      ]);
      const ok = all.filter((r) => r.status === 'fulfilled');
      if (!ok.length) throw all[0].reason;
      return ok.flatMap((r) => r.value).filter((r) => r.title && r.point.every(Number.isFinite));
    },

    parcelByPnu: async (pnu) => (await features({ attrFilter: `pnu:=:${pnu}` }))[0] ?? null,
    parcelAt: async ([x, y]) => (await features({ geomFilter: `POINT(${x} ${y})` }))[0] ?? null,
    parcelsIn: ([w, s, e, n]) => features({ geomFilter: `BOX(${w},${s},${e},${n})`, size: 1000 }),

    ledger: land('ladfrlList'),
    uses: land('getLandUseAttr'),
    traits: land('getLandCharacteristics'),
    prices: land('getIndvdLandPriceAttr'),
  };
}
