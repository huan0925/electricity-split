// Tenant view: the real page opened from a shared room link shows only that room, no calculator.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { computeSplit } from '../src/calc.js';
import { roomShareData, shareUrl } from '../src/share.js';

const r = computeSplit({
  months: 2, season: 'nonSummer', totalKwh: 800, billAmount: 1815, publicKwh: null, mode: 'taipower', custom: {},
  rooms: [{ name: 'A', prev: 1000, curr: 1200 }, { name: 'B', prev: 500, curr: 750 }, { name: 'C', prev: 0, curr: 275 }],
});
const link = shareUrl('https://example.test/es/', roomShareData(r, 1, { periodLabel: '115年10–11月' }));

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, { url: link });
const { window } = dom;
const copied = [];
Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async (t) => { copied.push(t); } } });
for (const k of ['document', 'FormData', 'Node', 'location']) globalThis[k] = window[k];
globalThis.window = window;
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true });
await import('../src/app.js');
const doc = window.document;
const $ = (s) => doc.querySelector(s);

test('shared link shows only that room, with no calculator and no other rooms', async () => {
  assert.equal($('#tenant').hidden, false);
  assert.equal($('#form').hidden, true);
  assert.equal($('#results').hidden, true);
  const text = $('#tenant').textContent;
  assert.match(text, /115年10–11月 電費：B/);
  assert.match(text, /應繳 \$624/);
  assert.match(text, /電表 500 → 750，自用 250 度/);
  assert.match(text, /每間 25 度/);
  assert.match(text, /\(250 \+ 25\) 度 × \$1,815 ÷ 800 度 = 623\.91 → \$624（尾差 \+1）/);
  assert.doesNotMatch(text, /\$510|\$681/);
  assert.match(text, /你的用電 250 度 ＋ 公共分攤 25 度/);
  assert.match($('.verified').textContent, /已自動核對/);
  assert.equal($('#progress').hidden, true);
  assert.equal($('#tenantCheckLink').hidden, true);
  assert.ok([...doc.querySelectorAll('#tenant a')].some((a) => a.getAttribute('href') === 'check.html'), 'tenant bill links the overcharge checker');
  assert.ok($('#tenant .receipt'), 'tenant bill is a receipt');
  assert.equal($('#tenant .stamp'), null, 'no compliance stamp');
  assert.equal($('#tenant .over-warning'), null, 'Taipower mode is never over the cap');
  [...doc.querySelectorAll('#tenant button')].find((b) => b.textContent.includes('複製')).click();
  await new Promise((res) => setTimeout(res, 0));
  assert.match(copied.at(-1), /應繳：\$624/);
});

test('a tampered link shows an error, never a bill', () => {
  window.location.hash = window.location.hash.replace('a=624', 'a=100');
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  assert.match($('#tenant').textContent, /連結無法讀取/);
  assert.doesNotMatch($('#tenant').textContent, /應繳/);
});

test('an over-cap custom-price link shows a clear warning, no stamp', () => {
  const over = computeSplit({
    months: 2, season: 'nonSummer', totalKwh: 800, billAmount: 1815, publicKwh: null, mode: 'custom',
    custom: { pricing: 'flat', flat: '5', summer: '', nonSummer: '' },
    rooms: [{ name: 'A', prev: 1000, curr: 1200 }, { name: 'B', prev: 500, curr: 750 }, { name: 'C', prev: 0, curr: 275 }],
  });
  assert.ok(over.ok);
  window.location.hash = new URL(shareUrl('https://example.test/es/', roomShareData(over, 0))).hash;
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  assert.equal($('#tenant .stamp'), null);
  assert.match($('#tenant .over-warning').textContent, /^注意：這期每度 5 元，超過台電當期每度平均電價 2\.2688 元（合法上限），每度多收 2\.7313 元/);
});

test('clearing the fragment returns to the calculator', () => {
  window.location.hash = '';
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  assert.equal($('#tenant').hidden, true);
  assert.equal($('#form').hidden, false);
  assert.equal($('#progress').hidden, false);
});
