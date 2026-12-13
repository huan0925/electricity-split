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
for (const k of ['document', 'FormData', 'Node']) globalThis[k] = window[k];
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
  const msg = $('#results textarea').value;
  assert.match(msg, /【A】\$510/);
  assert.match(msg, /【B】\$624/);
  assert.match(msg, /【C】\$681/);

  [...doc.querySelectorAll('#results button')].find((b) => b.textContent.includes('一鍵複製')).click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(copied.at(-1), msg);
  assert.match(results(), /已複製/);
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
  assert.match($('#results textarea').value, /【A】\$510/);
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
  assert.match($('#results textarea').value, /每度收費：2 元（房東自訂，非夏月價）/);
});

test('invalid readings show an error, not a result', () => {
  const room = doc.querySelectorAll('#rooms .room')[0];
  type(room.querySelector('[data-f="curr"]'), '900');
  assert.match(results(), /A：本期讀數不可小於上期讀數/);
  assert.equal($('#results textarea'), null);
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
