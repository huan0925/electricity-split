// UI smoke test: loads the real index.html, runs the real app.js against jsdom, types like a user.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, { url: 'https://example.test/' });
const { window } = dom;
const copied = [];
Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async (t) => { copied.push(t); } } });
for (const k of ['document', 'FormData', 'Node', 'location']) globalThis[k] = window[k];
globalThis.window = window;
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true });

await import('../src/app.js');
const doc = window.document;
const $ = (s) => doc.querySelector(s);
const results = () => $('#results').textContent;

function type(el, value) {
  el.value = value;
  el.dispatchEvent(new window.Event('input', { bubbles: true }));
}
function choose(name, value) {
  const el = doc.querySelector(`input[name="${name}"][value="${value}"]`);
  el.checked = true;
  el.dispatchEvent(new window.Event('change', { bubbles: true }));
}
function fillRooms(rows) {
  const els = [...doc.querySelectorAll('#rooms .room')];
  rows.forEach(([name, prev, curr], i) => {
    type(els[i].querySelector('[data-f="name"]'), name);
    type(els[i].querySelector('[data-f="prev"]'), prev);
    type(els[i].querySelector('[data-f="curr"]'), curr);
  });
}

const shown = (sel) => !$(sel).hidden;

test('step 1 first: no billing method picked, steps 2–3 and results hidden', () => {
  assert.equal(doc.querySelectorAll('input[name="mode"]:checked').length, 0);
  assert.ok(shown('#step1'));
  assert.equal(shown('#step2'), false);
  assert.equal(shown('#step3'), false);
  assert.equal(shown('#results'), false);
  assert.equal(results(), '');
  assert.equal(doc.querySelectorAll('#rooms .room').length, 3);
  assert.match($('#rateSource').textContent, /查核日 2026-12-13/);
});

test('step 2 for Taipower shows only bill inputs, no custom price fields', () => {
  choose('mode', 'taipower');
  assert.ok(shown('#step2'));
  assert.ok(shown('#step3'));
  assert.ok(shown('#results'));
  assert.equal(shown('#customFields'), false);
  assert.equal($('#step2Title').textContent, '2. 台電帳單');
  assert.match($('#billAmountHint').textContent, /每度平均電價分攤/);
  assert.match(results(), /即時顯示/);
});

test('step 2 for custom price adds price inputs and relabels the bill amount as the cap check', () => {
  choose('mode', 'custom');
  assert.ok(shown('#customFields'));
  assert.ok(shown('#flatPrice'));
  assert.equal(shown('#seasonalPrice'), false);
  assert.equal($('#step2Title').textContent, '2. 台電帳單與自訂價格');
  assert.match($('#billAmountLabel').textContent, /檢查上限/);
  assert.match($('#billAmountHint').textContent, /合法每度上限/);
  choose('mode', 'taipower');
  assert.equal(shown('#customFields'), false);
  assert.equal($('#step2Title').textContent, '2. 台電帳單');
});

test('Taipower mode end to end: reconciles to the bill and builds the LINE message', async () => {
  $('[name="season"]').value = 'nonSummer';
  type($('[name="periodLabel"]'), '115年10–11月');
  type($('[name="totalKwh"]'), '800');
  type($('[name="billAmount"]'), '1815');
  fillRooms([['A', '1000', '1200'], ['B', '500', '750'], ['C', '0', '275']]);

  assert.match(results(), /合計 \$1,815 ＝ 台電帳單 \$1,815 ✔/);
  assert.match(results(), /與帳單相符/);
  assert.match(results(), /電表 1,000 → 1,200，自用 200 度/); // readings shown on the page, not only in LINE
  assert.match(results(), /\(250 \+ 25\) 度 × \$1,815 ÷ 800 度 = 623\.91 → \$624（尾差 \+1）/);
  const msg = $('#lineAll').value;
  assert.match(msg, /【A】\$510/);
  assert.match(msg, /【B】\$624/);
  assert.match(msg, /【C】\$681/);

  [...doc.querySelectorAll('#results button')].find((b) => b.textContent.includes('一鍵複製')).click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(copied.at(-1), msg);
  assert.match(results(), /已複製/);
});

test('each room gets its own LINE message and link, and the combined message stays', async () => {
  const cards = [...doc.querySelectorAll('#results .room-share')];
  assert.equal(cards.length, 3);
  assert.deepEqual(cards.map((c) => c.querySelector('summary').textContent), ['A：$510', 'B：$624', 'C：$681']);
  const b = cards[1];
  const msg = b.querySelector('textarea').value;
  assert.match(msg, /^⚡ 115年10–11月 電費：B\n應繳：\$624/);
  assert.doesNotMatch(msg, /\$510|\$681/);
  const link = b.querySelector('.room-link').value;
  assert.ok(link.startsWith('https://example.test/#v=1&'));
  assert.ok(msg.includes(`明細：${link}`));
  assert.ok($('#lineAll').value.includes('【A】$510'));

  [...b.querySelectorAll('button')].find((x) => x.textContent.includes('複製訊息')).click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(copied.at(-1), msg);
  [...b.querySelectorAll('button')].find((x) => x.textContent.includes('複製連結')).click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(copied.at(-1), link);
  assert.match(b.textContent, /已複製連結/);
});

test('bill amount auto-fills from total kWh, follows season and months, and can be overridden', () => {
  const bill = $('[name="billAmount"]');
  type(bill, '');
  assert.equal(bill.value, '1815'); // 800 kWh, 雙月, 非夏月
  assert.ok(bill.classList.contains('auto'));
  assert.equal($('[data-tag-for="billAmount"]').hidden, false);
  assert.match(results(), /帳單金額（累進費率估算）/);
  assert.match($('#lineAll').value, /約 \$1,815（依累進費率估算/);

  const season = $('[name="season"]');
  season.value = 'summer';
  season.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.equal(bill.value, '2030');
  const months = $('[name="months"]');
  months.value = '1';
  months.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.equal(bill.value, '3067');
  assert.match(results(), /合計 \$3,067 ＝ 台電帳單 \$3,067 ✔/);

  type(bill, '1900'); // actual bill differs → manual override wins and is no longer auto
  assert.equal(bill.classList.contains('auto'), false);
  assert.equal($('[data-tag-for="billAmount"]').hidden, true);
  type($('[name="totalKwh"]'), '810');
  assert.equal(bill.value, '1900');
  assert.match(results(), /合計 \$1,900 ＝ 台電帳單 \$1,900 ✔/);

  season.value = 'nonSummer';
  season.dispatchEvent(new window.Event('change', { bubbles: true }));
  months.value = '2';
  months.dispatchEvent(new window.Event('change', { bubbles: true }));
  type($('[name="totalKwh"]'), '800');
  type(bill, '1815');
});

test('public kWh auto-fills from total − rooms, is split equally and appears in the result and LINE message', () => {
  const pub = $('[name="publicKwh"]');
  assert.equal(pub.value, '75');
  assert.ok(pub.classList.contains('auto'));
  assert.match(results(), /800 − 725 = 75 度，3 間平分，每間 25 度/);
  assert.match($('#lineAll').value, /公共用電：800 − 725 = 75 度，3 間平分，每間 25 度/);
});

test('entering public kWh without a total derives the total and the bill, and still reconciles', () => {
  const pub = $('[name="publicKwh"]');
  const total = $('[name="totalKwh"]');
  const bill = $('[name="billAmount"]');
  type(total, '');
  type(bill, '');
  type(pub, '75');
  assert.equal(total.value, '800');
  assert.ok(total.classList.contains('auto'));
  assert.equal(bill.value, '1815');
  assert.match(results(), /合計 \$1,815 ＝ 台電帳單 \$1,815 ✔/);
  const msg = $('#lineAll').value;
  assert.match(msg, /公共用電：75 度（公共電表；總度數 = 各房 725 \+ 公共 75 = 800 度），3 間平分，每間 25 度/);
  assert.match(msg, /【A】\$510/);
  assert.match(msg, /【B】\$624/);
  assert.match(msg, /【C】\$681/);

  type(total, '790'); // typed total that disagrees with rooms + public
  assert.match(results(), /各房 725 度 \+ 公共 75 度 = 800 度，與台電帳單總度數 790 度不符/);
  type(pub, ''); // back to auto: public = 790 − 725
  assert.equal(pub.value, '65');
  type(total, '800');
  type(bill, '1815');
  assert.equal(pub.value, '75');
});

test('custom year-round overcharge shows the warning numbers', () => {
  choose('mode', 'custom');
  assert.equal($('#customFields').hidden, false);
  type($('[name="flat"]'), '5');
  const warn = $('.banner.warn');
  assert.ok(warn, 'warning banner shown');
  assert.match(warn.textContent, /每度 5 元高於台電當期每度平均電價 2\.2688 元（每度多收 2\.7313 元），本期合計比帳單多收 \$2,185/);
  assert.match(warn.textContent, /每度最高可收 2\.26 元/);
});

test('custom price at the legal max shows compliance instead', () => {
  type($('[name="flat"]'), '2.26');
  assert.equal($('.banner.warn'), null);
  assert.match($('.banner.ok').textContent, /✔ 每度 2\.26 元 ≤ 台電當期每度平均電價 2\.2688 元/);
});

test('switching method keeps entered data; a leftover custom price never affects Taipower amounts', () => {
  choose('mode', 'taipower');
  assert.equal($('.banner.warn'), null);
  assert.equal($('.banner.ok'), null);
  assert.match(results(), /合計 \$1,815 ＝ 台電帳單 \$1,815 ✔/);
  assert.match($('#lineAll').value, /【A】\$510/);
  choose('mode', 'custom');
  assert.equal($('[name="flat"]').value, '2.26');
  assert.match($('.banner.ok').textContent, /每度 2\.26 元/);
});

test('seasonal pricing toggles inputs and uses the season price', () => {
  choose('pricing', 'seasonal');
  assert.equal($('#seasonalPrice').hidden, false);
  assert.equal($('#flatPrice').hidden, true);
  type($('[name="summer"]'), '5.5');
  type($('[name="nonSummer"]'), '2');
  assert.match($('#lineAll').value, /每度收費：2 元（房東自訂，非夏月價）/);
});

test('invalid readings show an error, not a result', () => {
  const room = doc.querySelectorAll('#rooms .room')[0];
  type(room.querySelector('[data-f="curr"]'), '900');
  assert.match(results(), /A：本期讀數不可小於上期讀數/);
  assert.equal($('#lineAll'), null);
});

test('add / remove rooms, capped at 10', () => {
  for (let i = 0; i < 12; i++) $('#addRoom').click();
  assert.equal(doc.querySelectorAll('#rooms .room').length, 10);
  assert.equal($('#addRoom').disabled, true);
  doc.querySelector('#rooms .room .remove').click();
  assert.equal(doc.querySelectorAll('#rooms .room').length, 9);
});

test('room names are rendered as text, never HTML', () => {
  doc.querySelectorAll('#rooms .room').forEach((r, i) => { if (i > 2) r.remove(); });
  fillRooms([['<img src=x onerror=alert(1)>', '1000', '1200'], ['B', '500', '750'], ['C', '0', '275']]);
  assert.equal($('#results img'), null);
  assert.match(results(), /<img src=x/);
});

test('the last room cannot be removed', () => {
  const rows = () => doc.querySelectorAll('#rooms .room');
  while (rows().length > 1) rows()[0].querySelector('.remove').click();
  assert.equal(rows()[0].querySelector('.remove').disabled, true);
  rows()[0].querySelector('.remove').click();
  assert.equal(rows().length, 1);
});

test('footer legal note and disclaimer match the spec wording', () => {
  const footer = doc.querySelector('footer').textContent;
  assert.match(footer, /以度數計費者，每度電費不得超過該租賃標的電費單之當期每度平均電價；113年7月15日前已簽訂之租約不溯及適用。/);
  assert.match(footer, /本工具僅供試算參考，不構成法律意見，實際應以台電帳單及契約為準。/);
});
