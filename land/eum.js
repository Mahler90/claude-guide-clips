// 토지이음(eum.go.kr)의 공개 페이지에서 토지이용계획 내용을 읽는다. 인증키가 필요 없다.
// 공식 API가 아니라 화면을 읽는 방식이라, 토지이음이 화면을 바꾸면 parse* 함수를 고쳐야 한다.
import { eumUrl, splitTop } from './lib.js';

const BASE = 'https://www.eum.go.kr/web/ar/lu/';
const CHANGED = '토지이음 화면 구성이 달라져 읽지 못했습니다. 토지이음 원문에서 확인해 주세요.';

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** 페이지 하나를 받아 문서로 만든다. 연결이 끊기면 두 번 더 시도하고, 응답이 없으면 바로 포기한다. form을 주면 POST로 보낸다 */
async function load(url, form) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, {
        ...(form && { method: 'POST', body: new URLSearchParams(form) }),
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = new TextDecoder('euc-kr').decode(await res.arrayBuffer());
      return new DOMParser().parseFromString(html, 'text/html');
    } catch (e) {
      if (attempt === 3 || e.name === 'TimeoutError') throw new Error('토지이음에 연결하지 못했습니다.');
      await pause(500 * attempt);
    }
  }
}

/**
 * 확인도면·범례 그림을 data URL로 받는다. 토지이음은 서버가 여러 대이고 그림은 페이지를 만든 서버에만 있는데,
 * 다른 사이트에서는 그 서버로 이어 주는 쿠키를 쓸 수 없어 빈 응답이 자주 온다. 그림이 올 때까지 다시 받는다.
 */
async function image(url, wanted, limit) {
  const end = Date.now() + limit;
  while (Date.now() < end && wanted()) {
    try {
      const res = await fetch(url, {
        credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(5000),
      });
      const blob = await res.blob();
      if (blob.size && blob.type.startsWith('image/')) {
        return await new Promise((done, fail) => {
          const reader = new FileReader();
          reader.onload = () => done(reader.result);
          reader.onerror = fail;
          reader.readAsDataURL(blob);
        });
      }
    } catch {}
    await pause(300);
  }
  throw new Error('토지이음에서 그림을 받지 못했습니다. 토지이음 원문에서 볼 수 있습니다.');
}

const textOf = (node) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** <br>을 줄바꿈으로 살려 읽는다 */
const linesOf = (node) => {
  const copy = node.cloneNode(true);
  copy.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  return copy.textContent.split('\n').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
};

/** 토지이음 주소로 된 그림만 허용한다 */
const imageOf = (img) => {
  const url = new URL(img?.getAttribute('src') ?? '', BASE);
  return url.origin === 'https://www.eum.go.kr' && url.search ? url.href : null;
};

/** 지역·지구 칸: 이름 뒤에 설명 팝업이 이어지는 구조 */
function parseMarks(cell) {
  return [...(cell?.children ?? [])]
    .filter((el) => el.tagName === 'A' && textOf(el))
    .map((a) => {
      let pop = a.nextElementSibling;
      while (pop && pop.tagName !== 'A' && !pop.classList.contains('layer_pop')) pop = pop.nextElementSibling;
      const body = pop?.classList.contains('layer_pop') ? pop.querySelector('.layer_body')?.cloneNode(true) : null;
      const about = textOf(body?.querySelector('strong'));
      body?.querySelectorAll('strong, .live_bottom').forEach((el) => el.remove());
      const full = textOf(a);
      const relation = /\((접합|저촉|포함|일부[^)]*)\)/.exec(full);
      return { name: relation ? full.replace(relation[0], '') : full, relation: relation?.[1] ?? '', about, basis: textOf(body) };
    });
}

/** 지역·지구별 근거 법령 목록 */
function parseLaws(root) {
  return [...(root?.querySelectorAll('.act_contxt') ?? [])]
    .map((box) => ({
      zone: textOf(box.querySelector('.title')),
      laws: [...box.querySelectorAll('a[onclick*="show_detail"]')].map((a) => {
        const args = [...a.getAttribute('onclick').matchAll(/'([^']*)'/g)].map((m) => m[1]);
        a.querySelectorAll('.blind').forEach((el) => el.remove());
        return { name: textOf(a), about: textOf(a.parentElement.querySelector('.mblock')).replace(/^\(|\)$/g, ''), args };
      }),
    }))
    .filter((g) => g.zone && g.laws.length);
}

export function parsePage(doc) {
  const plan = doc.getElementById('present_mark1');
  const other = doc.getElementById('present_mark2');
  const script = [...doc.scripts].map((el) => el.textContent).join('\n');
  const scriptVar = (name) => new RegExp(`var\\s+${name}\\s*=\\s*"([^"]*)"`).exec(script)?.[1] ?? '';
  if (!plan || !other) throw new Error(scriptVar('resultCode') === '4017' ? '토지이음에 등록되지 않은 지번입니다.' : CHANGED);
  const jimok = doc.getElementById('present_class')?.cloneNode(true);
  jimok?.querySelectorAll('.ico_q').forEach((el) => el.remove());
  const image = imageOf(doc.querySelector('.map_a_img img'));
  return {
    jimok: textOf(jimok),
    area: Number(textOf(doc.getElementById('present_area')).replace(/[^\d.]/g, '')) || null,
    plan: parseMarks(plan),
    other: parseMarks(other),
    extra: linesOf(doc.getElementById('present_mark3') ?? doc.createElement('td')).flatMap(splitTop),
    drawing: image && {
      image,
      legend: [...doc.querySelectorAll('.legend li')].map((li) => ({ name: textOf(li), image: imageOf(li.querySelector('img')) })),
    },
    laws: parseLaws(doc.getElementById('act_content')),
    codes: doc.getElementById('ucodes')?.value ?? '',
    // 시설별 건축 가능 여부 표를 요청할 때 그대로 돌려주는 값
    tableForm: Object.fromEntries(['sUcodeListExt', 'facilityTableUcodeList', 'sehUcodeListExt'].map((name) => [name, scriptVar(name)])),
  };
}

const baseDate = (doc) => /기준일\s*:\s*(\d{4}\.\d{2}\.\d{2})/.exec(textOf(doc.body))?.[1] ?? '';

/** 건폐율·용적률 탭: 시·군 조례로 정한 값 */
export function parseRatios(doc) {
  const zones = [...doc.querySelectorAll('input[name="car_ucode"]')].map(({ value: code }) => {
    const input = (kind) => doc.getElementById(`${kind}_basic_${code}`);
    const read = (kind) => ({
      value: Number(input(kind)?.value) || null,
      text: input(kind) ? linesOf(input(kind).closest('td')).join(' ') : '',
    });
    return { name: doc.getElementById(`car_uname_${code}`)?.value ?? '', bcr: read('gun'), far: read('yong') };
  });
  return { zones: zones.filter((z, i, all) => z.name && all.findIndex((o) => o.name === z.name) === i), date: baseDate(doc) };
}

/** 층수·높이제한 탭: 정북방향 일조 이격거리와 근거 법령 */
export function parseHeights(doc) {
  const north = [...doc.querySelectorAll('.anal_c03_top span')].map((span) => {
    const lines = linesOf(span);
    return { height: lines[0] ?? '', setback: (lines.at(-1) ?? '').replace(/^부분높이\s*/, '해당 높이의 ') };
  });
  return {
    north: north.some((n) => /[1-9]/.test(n.setback)) ? north : [],
    laws: parseLaws(doc.body),
    date: baseDate(doc),
  };
}

/** 표의 기호: 원은 건축가능, X는 건축금지. 세모는 조건·예외가 붙은 것으로, 상세 판정은 가능일 수도 금지일 수도 있다 */
const markOf = (cell) => {
  const icon = cell.querySelector('img')?.getAttribute('src') ?? '';
  if (icon.includes('ico_won')) return 'ok';
  if (icon.includes('ico_semo')) return 'cond';
  return /^x$/i.test(textOf(cell)) ? 'no' : '';
};

/** 행위가능여부 탭: 건축법 별표의 시설마다 용도지역·지구별로 지을 수 있는지 */
export function parseFacilities(doc) {
  const table = doc.getElementById('resultTb');
  if (!table) throw new Error(CHANGED);
  const groups = [];
  for (const tr of table.querySelectorAll('tbody tr')) {
    const link = tr.querySelector('a[onclick*="act_layer"]');
    if (!link) {
      if (textOf(tr)) groups.push({ name: textOf(tr).replace(/^-\s*/, ''), items: [] });
      continue;
    }
    const [, name, , luGrCd = '', luCd = '', lunCd = ''] = [...link.getAttribute('onclick').matchAll(/'([^']*)'/g)].map((m) => m[1]);
    if (!groups.length) groups.push({ name: '시설', items: [] });
    groups.at(-1).items.push({ name, codes: { luGrCd, luCd, lunCd }, marks: [...tr.cells].slice(2).map(markOf) });
  }
  return {
    zones: [...table.querySelectorAll('input[name="act_uname"]')].map((el) => el.value),
    groups: groups.filter((g) => g.items.length),
  };
}

/** 시설 하나의 지역·지구별 판정과 조건. 언급이 없는 지역·지구는 이름만 따로 모은다 */
export function parseFacility(doc) {
  const found = [];
  const silent = [];
  for (const tr of doc.querySelectorAll('tbody tr')) {
    const [zone, verdict, terms] = tr.cells;
    if (!terms) continue;
    const name = textOf(zone.querySelector('.tip'));
    const result = textOf(verdict.querySelector('.font_blue02, .font_red, .tip span'));
    if (!result) silent.push(name);
    else found.push({ zone: name, result, about: textOf(verdict.querySelector('.poptip .con')), terms: linesOf(terms) });
  }
  return { found, silent };
}

/** 법령 조문 본문 */
export function parseLaw(doc) {
  const link = doc.querySelector('a.direct_btn')?.getAttribute('href') ?? '';
  doc.querySelectorAll('.directp_div, script, style').forEach((el) => el.remove());
  const blocks = [...doc.querySelectorAll('p')];
  return {
    lines: (blocks.length ? blocks : [doc.body]).flatMap(linesOf),
    link: /^https?:\/\//.test(link) ? link : '',
  };
}

const query = (page, params) => load(`${BASE}${page}.jsp?${new URLSearchParams(params)}`);

export const eum = {
  image,

  page: async (pnu) => parsePage(await load(eumUrl(pnu))),

  ratios: async (pnu, codes) =>
    parseRatios(await query('luLandDetUseGYAjax', { ucodes: codes, sggcd: pnu.slice(0, 5), pnu, carGbn: 'GY' })),

  heights: async (pnu, codes) =>
    parseHeights(await query('luLandDetUseCAjax', { ucodes: codes, markUcodes: '', sggcd: pnu.slice(0, 5), pnu, carGbn: 'C' })),

  /** 건축선(K), 대지 안의 공지(K2), 접도 요건(D) */
  roads: async (pnu, codes) => {
    const tabs = [['건축선', 'K'], ['대지 안의 공지', 'K2'], ['접도 요건', 'D']];
    const docs = await Promise.all(tabs.map(([, carGbn]) =>
      query('luLandDetUseKDAjax', { ucodes: codes, sggcd: pnu.slice(0, 5), pnu, carGbn })));
    return docs.flatMap((doc, i) => {
      const laws = parseLaws(doc.body).flatMap((g) => g.laws);
      return laws.length ? [{ zone: tabs[i][0], laws: laws.filter((l, n) => laws.findIndex((o) => o.name === l.name) === n) }] : [];
    });
  },

  facilities: async (pnu, form) => parseFacilities(await load(`${BASE}luLandDetAnal01.jsp`, { pnu, ...form })),

  facility: async (pnu, codes, item) =>
    parseFacility(await query('luLandDetActPopAjax', { ucodes: codes, authCd: pnu.slice(0, 5), pnu, ...item })),

  law: async ([law_cd, jo_no, byul_yn, exec_dt, order_no, ucode, tbl_gbn, car_gbn = '']) =>
    parseLaw(await query('luLandDetLawContAjax', { law_cd, jo_no, byul_yn, exec_dt, order_no, ucode, tbl_gbn, car_gbn })),
};
