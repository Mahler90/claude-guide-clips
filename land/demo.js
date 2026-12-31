// 인증키 없이 화면을 둘러보기 위한 가상 데이터. 실제 필지가 아니다.
import { contains, geometryArea } from './lib.js';

const X0 = 127.0;
const Y0 = 37.5;
const M = 1 / 111000;
const at = (x, y) => [X0 + (x * M) / Math.cos((Y0 * Math.PI) / 180), Y0 + y * M];

const lots = [];
const add = (main, sub, corners, jimok, zone, price) => {
  const ring = corners.map(([x, y]) => at(x, y));
  ring.push(ring[0]);
  const pnu = `00000000001${String(main).padStart(4, '0')}${String(sub).padStart(4, '0')}`;
  const lot = sub ? `${main}-${sub}` : `${main}`;
  lots.push({
    feature: {
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [ring] },
      properties: { pnu, jibun: `${lot}${jimok[0]}`, addr: `예시도 예시시 가상동 ${lot}`, jiga: String(price), gosi_year: '2026' },
    },
    jimok,
    zone,
    price,
  });
};

// 도로로 나뉜 블록 네 개
[
  [-92, 8, '제2종일반주거지역', 4120000],
  [8, 8, '일반상업지역', 11850000],
  [-92, -72, '제2종일반주거지역', 3980000],
  [8, -72, '준주거지역', 6740000],
].forEach(([bx, by, zone, price], b) => {
  const cuts = [0, 19 + b, 41 - b, 62 + b * 2, 84];
  for (let i = 0; i < 4; i++) {
    const [l, r] = [bx + cuts[i], bx + cuts[i + 1]];
    const mid = by + 31 + ((i * 3 + b) % 5);
    add(12 + b, i * 2 + 1, [[l, by], [r, by], [r, mid], [l, mid]], '대', zone, price + i * 90000);
    add(12 + b, i * 2 + 2, [[l, mid], [r, mid], [r, by + 64], [l, by + 64]], '대', zone, price + i * 70000);
  }
});
add(20, 0, [[-8, -80], [8, -80], [8, 80], [-8, 80]], '도로', '일반상업지역', 1900000);
add(21, 0, [[-100, -8], [-8, -8], [-8, 8], [-100, 8]], '도로', '제2종일반주거지역', 1500000);
add(22, 0, [[8, -8], [100, -8], [100, 8], [8, 8]], '도로', '준주거지역', 1500000);

const wait = (v) => new Promise((r) => setTimeout(r, 180, v));
const find = (pnu) => lots.find((l) => l.feature.properties.pnu === pnu);
const use = (code, name, rel = '포함') => ({
  pnu: 'demo', prposAreaDstrcCode: code, prposAreaDstrcCodeNm: name, cnflcAtNm: rel,
});

export const DEMO_CENTER = [Y0, X0];
export const DEMO_PNU = lots[11].feature.properties.pnu;

export const demoApi = {
  tile: null,
  search: (q) =>
    wait(
      lots
        .filter((l) => l.jimok === '대' && l.feature.properties.addr.includes(q.trim()))
        .slice(0, 8)
        .map((l) => ({
          kind: '지번',
          title: l.feature.properties.addr,
          sub: '예시 데이터',
          pnu: l.feature.properties.pnu,
          point: l.feature.geometry.coordinates[0][0],
        })),
    ),
  parcelByPnu: (pnu) => wait(find(pnu)?.feature ?? null),
  parcelAt: (p) => wait(lots.find((l) => contains(l.feature.geometry, p))?.feature ?? null),
  parcelsIn: () => wait(lots.map((l) => l.feature)),
  ledger: (pnu) => {
    const l = find(pnu);
    return wait([{
      pnu, lndcgrCodeNm: l.jimok, posesnSeCodeNm: l.jimok === '도로' ? '시유지' : '개인',
      lndpclAr: geometryArea(l.feature.geometry).toFixed(1),
    }]);
  },
  uses: (pnu) => {
    const { zone } = find(pnu);
    const rows = [
      use('UQA001', '도시지역'),
      use('UQA999', zone),
      use('UQS118', '소로2류(폭 8m~10m)', '접합'),
      use('UBA100', '과밀억제권역'),
      use('UMZ100', '가축사육제한구역'),
      use('UDV100', '상대보호구역'),
    ];
    if (zone === '일반상업지역') rows.splice(2, 0, use('UQQ300', '지구단위계획구역'));
    return wait(rows);
  },
  traits: (pnu) =>
    wait([{
      pnu, stdrYear: '2026', ladUseSittnNm: '상업용', tpgrphHgCodeNm: '평지',
      tpgrphFrmCodeNm: '세로장방', roadSideCodeNm: '중로한면',
    }]),
  prices: (pnu) => {
    const { price } = find(pnu);
    const rates = [1, 0.972, 0.958, 1.013, 0.921, 0.846];
    return wait(rates.map((r, i) => ({
      pnu, stdrYear: String(2026 - i), pblntfPclnd: String(Math.round((price * r) / 1000) * 1000),
    })));
  },
};
