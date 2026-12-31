import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildLimits, contains, errorOf, geometryArea, groupUses, hostOf, interiorPoint, normalizeQuery, parcelFacts, parsePnu,
  priceHistory, recordsOf, samplePoints, splitAddress, splitTop, zoneFamily,
} from '../lib.js';

test('PNU를 본번·부번·산 번지로 푼다', () => {
  assert.equal(parsePnu('1168010100107370000').lot, '737');
  assert.equal(parsePnu('1168010100107360024').lot, '736-24');
  assert.equal(parsePnu('4182032521201610007').lot, '산 161-7');
  assert.equal(parsePnu('123'), null);
  assert.equal(parsePnu(undefined), null);
});

test('주소를 제목과 상위 주소로 나눈다', () => {
  assert.deepEqual(splitAddress('서울특별시 강남구 역삼동 737', '1168010100107370000'), {
    title: '역삼동 737', region: '서울특별시 강남구',
  });
  assert.deepEqual(splitAddress('경기도 가평군 가평읍 대곡리 산 161-7', '4182025022201610007'), {
    title: '대곡리 산 161-7', region: '경기도 가평군 가평읍',
  });
  assert.equal(splitAddress('', '1168010100107370000').title, '737');
});

test('감싼 이름과 무관하게 레코드를 찾는다', () => {
  const rec = { pnu: '1', a: 1 };
  assert.deepEqual(recordsOf({ ladfrlVOList: { ladfrlVOList: [rec], totalCount: '1' } }), [rec]);
  assert.deepEqual(recordsOf({ landUses: { field: rec } }), [rec]);
  assert.deepEqual(recordsOf({ landUses: { field: [], totalCount: '0' } }), []);
  assert.deepEqual(recordsOf(null), []);
});

test('오류 응답만 오류로 본다', () => {
  assert.equal(errorOf({ response: { status: 'ERROR', error: { code: 'INVALID_KEY', text: 'x' } } }).code, 'INVALID_KEY');
  assert.equal(errorOf({ response: { status: 'NOT_FOUND' } }), null);
  assert.equal(errorOf({ response: { status: 'OK' } }), null);
  assert.equal(errorOf({ landUses: { resultCode: 'INCORRECT_KEY', resultMsg: 'x' } }).code, 'INCORRECT_KEY');
  assert.equal(errorOf({ landUses: { resultCode: null, field: [] } }), null);
});

const use = (code, name, rel = '포함') => ({ prposAreaDstrcCode: code, prposAreaDstrcCodeNm: name, cnflcAtNm: rel });

test('지역·지구를 법령별로 나누고 용도지역을 앞에 둔다', () => {
  const g = groupUses([
    use('UQA001', '도시지역'), use('UQA122', '제2종일반주거지역'), use('UQA122', '제2종일반주거지역'),
    use('UBA100', '과밀억제권역'),
  ]);
  assert.deepEqual(g.plan.map((u) => u.name), ['제2종일반주거지역', '도시지역']);
  assert.deepEqual(g.other.map((u) => u.name), ['과밀억제권역']);
});

test('실제 필지의 지역·지구 구성 (토지이음, 역삼동 737)', () => {
  const g = groupUses([
    use('UDX200', '가로구역별 최고높이 제한지역'), use('UQQ300', '지구단위계획구역(테헤란로)'),
    use('UQP130', '리모델링지구(테헤란로 리모델링 활성화구역)'), use('UQA220', '일반상업지역'),
    use('UQS113', '광로3류(폭 40m~50m)', '접합'), use('UNE200', '대공방어협조구역(위탁고도:77-257m)'),
    use('UBA100', '과밀억제권역'),
  ]);
  assert.equal(g.plan[0].name, '일반상업지역');
  assert.equal(g.plan.length, 4);
  assert.equal(g.other.length, 3);
  const lim = buildLimits(g, 13156.7);
  assert.deepEqual(lim.zones, [{ name: '일반상업지역', bcr: 80, far: 1300, local: false }]);
  assert.ok(lim.districtPlan);
});

test('시·군 조례 값이 있으면 법정 상한 대신 쓴다', () => {
  const g = groupUses([use('UQA220', '일반상업지역')]);
  const ratio = (bcr, far, text) => [{ name: '일반상업지역', bcr: { value: bcr, text: `${bcr}%` }, far: { value: far, text } }];
  const lim = buildLimits(g, 1000, ratio(60, 800, '800% 600% (서울도심)'));
  assert.deepEqual(lim.zones, [{
    name: '일반상업지역', bcr: 60, far: 800, legal: { bcr: 80, far: 1300 }, local: true, extra: ['용적률 800% 600% (서울도심)'],
  }]);
  assert.equal(lim.floorArea, 8000);
  assert.deepEqual(buildLimits(g, 1000, ratio(60, 800, '800%')).zones[0].extra, []);
  assert.equal(buildLimits(g, 1000, ratio(null, null, '')).zones[0].local, false);
});

test('괄호 안 쉼표는 나누지 않는다', () => {
  assert.deepEqual(splitTop('허가구역(대상: 단독, 다가구 / 2026.8.26.~2027.8.25.)),허가구역(지목이 도로인 토지),건축선'), [
    '허가구역(대상: 단독, 다가구 / 2026.8.26.~2027.8.25.))', '허가구역(지목이 도로인 토지)', '건축선',
  ]);
  assert.deepEqual(splitTop('  '), []);
});

test('괄호 설명이 붙은 용도지역도 알아본다', () => {
  const lim = buildLimits(groupUses([use('UQA122', '제2종일반주거지역(7층이하)')]), 100);
  assert.equal(lim.zones[0].bcr, 60);
  assert.equal(zoneFamily('제2종일반주거지역(7층이하)'), 'res');
});

test('용도지역이 하나일 때만 규모를 계산하고, 접합은 제외한다', () => {
  const one = buildLimits(groupUses([use('UQA122', '제2종일반주거지역'), use('UQA220', '일반상업지역', '접합')]), 330);
  assert.equal(one.footprint, 198);
  assert.equal(one.floorArea, 825);
  const two = buildLimits(groupUses([use('UQA122', '제2종일반주거지역'), use('UQA220', '일반상업지역', '저촉')]), 330);
  assert.equal(two.zones.length, 2);
  assert.equal(two.floorArea, null);
});

test('공시지가를 최신순으로 정리하고 증감률을 붙인다', () => {
  const h = priceHistory([
    { stdrYear: '2024', pblntfPclnd: '1000000' }, { stdrYear: '2025', pblntfPclnd: '1100000' },
    { stdrYear: '2022', pblntfPclnd: '900000' }, { stdrYear: '2021', pblntfPclnd: '' },
  ]);
  assert.deepEqual(h.map((r) => r.year), ['2025', '2024', '2022']);
  assert.equal(Math.round(h[0].change), 10);
  assert.equal(h[1].change, null);
});

test('서비스 URL에서 주소만 남긴다', () => {
  assert.equal(hostOf('https://example.com/land/'), 'example.com');
  assert.equal(hostOf(' example.com '), 'example.com');
  assert.equal(hostOf('http://localhost:8000'), 'localhost:8000');
});

test('주소 입력을 다듬는다', () => {
  assert.equal(normalizeQuery('역삼동737'), '역삼동 737');
  assert.equal(normalizeQuery('서초동 １３５９－８'), '서초동 1359-8');
  assert.equal(normalizeQuery('서초동 1359번지 8호'), '서초동 1359-8');
  assert.equal(normalizeQuery('테헤란로152'), '테헤란로 152');
  assert.equal(normalizeQuery('강남파이낸스센터'), '강남파이낸스센터');
});

test('필지 경계 응답에서 지목과 공시지가를 읽는다', () => {
  const of = (properties) => parcelFacts({ properties });
  assert.deepEqual(of({ jibun: '737 대', jiga: '67300000', gosi_year: '2025' }), {
    jimok: '대', price: { price: 67300000, year: '2025' },
  });
  assert.equal(of({ jibun: '1359-49도', jiga: '' }).jimok, '도로');
  assert.deepEqual(of({ jibun: '12-3', jiga: '0' }), { jimok: '', price: null });
});

test('안쪽 점과 표본점은 ㄱ자·조각 필지에서도 필지 안에 있다', () => {
  const [x, y, u] = [127, 37.5, 0.0001];
  const ell = [[0, 0], [10, 0], [10, 2], [2, 2], [2, 10], [0, 10], [0, 0]].map(([a, b]) => [x + a * u, y + b * u]);
  const line = [[x, y - 0.01], [x, y - 0.01], [x, y - 0.01], [x, y - 0.01]];
  const g = { type: 'MultiPolygon', coordinates: [[line], [ell]] };
  assert.ok(contains(g, interiorPoint(g)));
  const points = samplePoints(g);
  assert.ok(points.length > 3 && points.every((p) => contains(g, p)));
  assert.equal(interiorPoint({ type: 'MultiPolygon', coordinates: [] }), null);
});

test('면적과 포함 여부 (구멍 있는 필지)', () => {
  const box = (x, y, w, d) => [[x, y], [x + w, y], [x + w, y + d], [x, y + d], [x, y]];
  const g = { type: 'Polygon', coordinates: [box(127, 37.5, 0.001, 0.001), box(127.0004, 37.5004, 0.0002, 0.0002)] };
  assert.ok(contains(g, [127.0001, 37.5001]));
  assert.ok(!contains(g, [127.0005, 37.5005]));
  assert.ok(!contains(g, [127.002, 37.5]));
  // 위도 37.5도에서 0.001도 = 약 88.5m x 111.0m
  assert.ok(Math.abs(geometryArea(g) - 88.5 * 111 * 0.96) < 60);
});
