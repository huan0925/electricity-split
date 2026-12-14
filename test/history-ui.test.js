// Item 6 in the real page: calendar dates drive 單／雙月, season and label; a saved period starts the next one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { STORAGE_KEY } from '../src/history.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, { url: 'https://example.test/' });
const { window } = dom;
window.confirm = () => true;
Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async () => {} } });
for (const k of ['document', 'FormData', 'Node', 'location']) globalThis[k] = window[k];
globalThis.window = window;
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true });
await import('../src/app.js');
const doc = window.document;
const $ = (sel) => doc.querySelector(sel);

const fire = (el, type) => el.dispatchEvent(new window.Event(type, { bubbles: true }));
const type = (el, v) => { el.value = v; fire(el, 'input'); };
const choose = (name, value) => { const el = $(`input[name="${name}"][value="${value}"]`); el.checked = true; fire(el, 'change'); };
const pickDate = (name, v) => { const el = $(`[name="${name}"]`); el.value = v; fire(el, 'change'); };

test('no history yet: the history card is hidden', () => {
  assert.equal($('#history').hidden, true);
});

test('date fields say to copy the bill\'s 計費期間 (ROC year) and skip 抄表日／收費日', () => {
  const hint = $('#periodSourceHint').textContent;
  assert.equal(hint, '照帳單「計費期間」填（例：110/03/25 就是 2021/03/25）；抄表日、收費日不用填。');
  assert.ok($('[name="periodEnd"]').closest('.row').nextElementSibling === $('#periodSourceHint'));
});

test('calendar dates set 雙月, the season and the period label', () => {
  choose('mode', 'taipower');
  $('[name="months"]').value = '1';
  $('[name="season"]').value = 'summer';
  pickDate('periodStart', '2026-10-15');
  pickDate('periodEnd', '2026-12-14');
  assert.equal($('[name="months"]').value, '2');
  assert.equal($('[name="season"]').value, 'nonSummer');
  assert.equal($('[name="periodLabel"]').value, '115年10/15–12/14');
  assert.ok($('[name="periodLabel"]').classList.contains('auto'));
  assert.match($('#periodHint').textContent, /61 天・雙月・非夏月/);
});

test('a period across 6/1 flags the day split; a typed label is kept', () => {
  pickDate('periodStart', '2026-05-10');
  pickDate('periodEnd', '2026-07-09');
  assert.equal($('[name="season"]').value, 'summer');
  assert.match($('#periodHint').textContent, /跨夏月 39 天、非夏月 22 天/);
  type($('[name="periodLabel"]'), '五到七月');
  pickDate('periodEnd', '2026-07-10');
  assert.equal($('[name="periodLabel"]').value, '五到七月');
  type($('[name="periodLabel"]'), ''); // clearing hands the label back to the dates
  assert.equal($('[name="periodLabel"]').value, '115年5/10–7/10');
});

test('全年同一價 hides 夏月／非夏月 in the period hint; 夏月／非夏月不同價 shows it again', () => {
  choose('mode', 'custom');
  choose('pricing', 'flat');
  pickDate('periodStart', '2026-05-10');
  pickDate('periodEnd', '2026-07-09');
  assert.equal($('#periodHint').textContent, '61 天・雙月（依日期自動判斷）');
  choose('pricing', 'seasonal');
  assert.match($('#periodHint').textContent, /61 天・雙月・夏月.*跨夏月 39 天、非夏月 22 天/);
  choose('pricing', 'flat');
  assert.doesNotMatch($('#periodHint').textContent, /夏月/);
  choose('mode', 'taipower');
  assert.match($('#periodHint').textContent, /雙月・夏月/);
});

test('end before start is shown as an error and leaves months/season alone', () => {
  pickDate('periodStart', '2026-12-14');
  pickDate('periodEnd', '2026-10-15');
  assert.match($('#periodHint').textContent, /結束日不可早於開始日/);
  assert.ok($('#periodHint').classList.contains('warn-text'));
  assert.equal($('[name="periodLabel"]').value, '');
});

test('save needs dates; saving stores only in localStorage and shows the history card', () => {
  pickDate('periodStart', '2026-10-15');
  pickDate('periodEnd', '2026-12-14');
  type($('[name="totalKwh"]'), '800');
  type($('[name="billAmount"]'), '1815');
  const rows = [...doc.querySelectorAll('#rooms .room')];
  [['A', '1000', '1200'], ['B', '500', '750'], ['C', '0', '275']].forEach(([n, p, c], i) => {
    type(rows[i].querySelector('[data-f="name"]'), n);
    type(rows[i].querySelector('[data-f="prev"]'), p);
    type(rows[i].querySelector('[data-f="curr"]'), c);
  });
  assert.match($('#results').textContent, /115年10\/15–12\/14/);
  $('#saveHistory').click();
  assert.match($('.save-panel .copy-status').textContent, /已存好「115年10\/15–12\/14」，共 1 期紀錄/);
  const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY));
  assert.equal(stored.length, 1);
  assert.deepEqual(stored[0].rooms.map((x) => x.amount), [510, 624, 681]);
  assert.equal($('#history').hidden, false);
  assert.match($('#history').textContent, /上一期：115年10\/15–12\/14，3 間，合計 \$1,815/);
  assert.equal(doc.querySelectorAll('#history .usage-row').length, 3);
  assert.ok($('#history .usage-row svg.spark rect.latest'));
});

test('save is disabled without period dates', () => {
  pickDate('periodEnd', '');
  assert.equal($('#saveHistory').disabled, true);
  assert.match($('.save-panel').textContent, /先在步驟 2 選好帳期/);
  pickDate('periodEnd', '2026-12-14');
  assert.equal($('#saveHistory').textContent, '更新這期紀錄');
});

test('start next period: dates continue, 上期讀數 = last 本期讀數, 本期 and bill blank', () => {
  $('#startNext').click();
  assert.equal($('[name="periodStart"]').value, '2026-12-15');
  assert.equal($('[name="periodEnd"]').value, '');
  assert.equal($('[name="totalKwh"]').value, '');
  assert.equal($('[name="billAmount"]').value, '');
  const rows = [...doc.querySelectorAll('#rooms .room')];
  assert.deepEqual(rows.map((row) => [row.querySelector('[data-f="name"]').value, row.querySelector('[data-f="prev"]').value, row.querySelector('[data-f="curr"]').value]),
    [['A', '1200', ''], ['B', '750', ''], ['C', '275', '']]);
  assert.equal($('input[name="mode"]:checked').value, 'taipower');
});

test('opening a saved period restores it; deleting the last one hides the card', () => {
  [...doc.querySelectorAll('#history .history-list button')].find((b) => b.textContent === '打開').click();
  assert.equal($('[name="periodEnd"]').value, '2026-12-14');
  assert.equal($('[name="billAmount"]').value, '1815');
  assert.match($('#results').textContent, /\$624/);
  $('#history .history-list .remove').click();
  assert.equal($('#history').hidden, true);
  assert.equal(JSON.parse(window.localStorage.getItem(STORAGE_KEY)).length, 0);
});
