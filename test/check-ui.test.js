// Item 7 in the real page: check.html + check.js under jsdom, typed like a tenant would.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync(new URL('../check.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, { url: 'https://example.test/es/check.html' });
const { window } = dom;
const copied = [];
Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async (t) => { copied.push(t); } } });
for (const k of ['document', 'FormData', 'Node', 'location']) globalThis[k] = window[k];
globalThis.window = window;
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true });
await import('../src/check.js');
const doc = window.document;
const $ = (sel) => doc.querySelector(sel);
const out = () => $('#checkResult').textContent;
const fire = (el, t) => el.dispatchEvent(new window.Event(t, { bubbles: true }));
const type = (name, v) => { const el = $(`[name="${name}"]`); el.value = v; fire(el, 'input'); };
const setSelect = (name, v) => { const el = $(`[name="${name}"]`); el.value = v; fire(el, 'change'); };
const choose = (name, v) => { const el = $(`input[name="${name}"][value="${v}"]`); el.checked = true; fire(el, 'change'); };

test('standalone page: SEO title, link to the landlord tool, empty state', () => {
  assert.match(doc.title, /電費每度收多少才合法/);
  assert.match($('meta[name="description"]').content, /當期每度平均電價/);
  assert.equal($('#toolLink').getAttribute('href'), './');
  assert.match(out(), /結果會馬上出現在這裡/);
  assert.equal($('input[name="lease"]:checked').value, 'unsure');
});

test('price and usage alone give an instant range verdict and a polite request for the bill', () => {
  setSelect('season', 'nonSummer');
  type('price', '5');
  type('usage', '250');
  assert.match(out(), /很可能超過上限，要看帳單才能確定/);
  assert.equal($('#checkResult .stamp'), null);
  assert.match($('#landlordMsg').value, /方便拍給我看一下嗎/);
  assert.ok($('#checkResult svg.compare'));
});

test('adding total kWh estimates the bill; typing the real amount gives the exact verdict', () => {
  type('totalKwh', '800');
  assert.equal($('[name="billAmount"]').value, '1815');
  assert.ok($('[name="billAmount"]').classList.contains('auto'));
  assert.match(out(), /依累進費率估算/);
  type('billAmount', '1815');
  assert.equal($('[name="billAmount"]').classList.contains('auto'), false);
  assert.match(out(), /每度 5 元，超過這期合法上限 2\.26 元/);
  assert.match(out(), /這期約多付\$683/);
  assert.equal($('#checkResult .stamp'), null);
  assert.equal($('#checkResult .verdict.over').textContent, '注意：每度 5 元，超過這期合法上限 2.26 元');
});

test('the lease choice changes the note and the message', () => {
  assert.match(out(), /適用於 113年7月15日 起簽訂的租約/);
  choose('lease', 'before');
  assert.match(out(), /不溯及既往，這個上限不直接適用/);
  assert.match($('#landlordMsg').value, /不過想跟您商量/);
  choose('lease', 'after');
  assert.match($('#landlordMsg').value, /這期最多約每度 2\.26 元/);
});

test('message: LINE button carries exactly the message; copy works; it links the tool and this check', async () => {
  const msg = $('#landlordMsg').value;
  assert.equal(decodeURIComponent(new URL($('#msgLine').href).searchParams.get('text')), msg);
  assert.match(msg, /分攤各房電費：https:\/\/example\.test\/es\//);
  assert.match(msg, /我的核對明細：https:\/\/example\.test\/es\/check\.html#c=1&p=5&u=250&tk=800&tb=1815&mo=2&se=n&l=a/);
  [...doc.querySelectorAll('#checkResult button')].find((b) => b.textContent === '複製訊息').click();
  await new Promise((res) => setTimeout(res, 0));
  assert.equal(copied.at(-1), msg);
});

test('a legal price shows no stamp and no message to the landlord', () => {
  type('price', '2.26');
  assert.equal($('#checkResult .stamp'), null);
  assert.equal($('#checkResult .verdict.legal').textContent, '每度 2.26 元，沒有超過這期合法上限 2.26 元');
  assert.match(out(), /沒有超過這期合法上限 2\.26 元/);
  assert.equal($('#landlordMsg'), null);
  assert.match($('#checkLink').value, /#c=1&p=2\.26&/);
});

test('errors block the result', () => {
  type('totalKwh', '100');
  assert.match(out(), /比你自己的 250 度還少/);
  assert.equal($('#checkResult .stamp'), null);
});

test('opening a shared check link fills the form and shows the same result', () => {
  window.location.hash = '#c=1&p=5&u=250&tk=800&tb=1815&mo=2&se=n&l=a';
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  assert.equal($('[name="price"]').value, '5');
  assert.equal($('[name="billAmount"]').value, '1815');
  assert.equal($('input[name="lease"]:checked').value, 'after');
  assert.match(out(), /超過這期合法上限 2\.26 元/);
});
