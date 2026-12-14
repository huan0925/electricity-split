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

test('standalone page: amount-check title, no lease question, link to the landlord tool, empty state', () => {
  assert.match(doc.title, /房東收的電費算對了嗎/);
  assert.match($('h1').textContent, /算對了嗎/);
  assert.equal($('[name="lease"]'), null);
  assert.doesNotMatch($('#checkForm').textContent, /租約|113\/7\/15/);
  assert.equal($('#toolLink').getAttribute('href'), './');
  assert.match(out(), /結果會馬上出現在這裡/);
  assert.equal($('input[name="mode"]:checked').value, 'price');
  assert.equal($('#priceRow').hidden, false);
  assert.equal($('#periodRow').hidden, true);
  assert.match($('#billHead').textContent, /選填/);
});

test('fixed price: a wrong amount shows the difference and a polite message; no bill, no legal cap', () => {
  setSelect('season', 'nonSummer');
  type('charged', '1350');
  type('usage', '250');
  type('publicKwh', '10');
  type('price', '5');
  assert.equal($('#checkResult .verdict.over').textContent, '不相符：房東收 $1,350，算出來應為 $1,300，多 $50');
  assert.match($('#checkResult .hero').textContent, /房東多收\$50/);
  assert.ok($('#checkResult svg.compare'));
  assert.match($('#landlordMsg').value, /兩邊差了 \$50/);
  assert.equal($('#legalRef'), null);
  assert.doesNotMatch(out(), /合法|上限/);
  // fixed price mode never auto-estimates the bill amount; total kWh alone still gives no cap
  type('totalKwh', '800');
  assert.equal($('[name="billAmount"]').value, '');
  assert.equal($('#legalRef'), null);
  type('billAmount', '1815');
  const legal = $('#legalRef');
  assert.equal(legal.tagName, 'DETAILS');
  assert.equal(legal.open, false);
  assert.match(legal.textContent, /高於這期台電帳單每度平均電價 2\.2688 元/);
  assert.ok($('#checkResult .receipt').compareDocumentPosition(legal) & window.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.match($('#checkResult .verdict').textContent, /多 \$50/); // the cap never changes the verdict
  type('billAmount', '');
  type('totalKwh', '');
});

test('message: LINE button carries exactly the message; copy works; it links this check and the tool', async () => {
  const msg = $('#landlordMsg').value;
  assert.equal(decodeURIComponent(new URL($('#msgLine').href).searchParams.get('text')), msg);
  assert.match(msg, /我的核對明細：https:\/\/example\.test\/es\/check\.html#c=2&a=1350&u=250&ps=10&m=p&p=5&mo=2&se=n/);
  assert.match(msg, /分攤各房電費：https:\/\/example\.test\/es\//);
  [...doc.querySelectorAll('#checkResult button')].find((b) => b.textContent === '複製訊息').click();
  await new Promise((res) => setTimeout(res, 0));
  assert.equal(copied.at(-1), msg);
});

test('the right amount shows a match and no message to the landlord', () => {
  type('charged', '1300');
  assert.equal($('#checkResult .verdict.match').textContent, '相符：房東收 $1,300，和算出來的一樣');
  assert.equal($('#landlordMsg'), null);
  assert.match($('#checkLink').value, /#c=2&a=1300&/);
});

test('Taipower mode without a bill estimates from the tenant\'s own kWh; no legal cap', () => {
  choose('mode', 'taipower');
  assert.equal($('#priceRow').hidden, true);
  assert.equal($('#periodRow').hidden, false);
  // 260 kWh bimonthly non-summer → $472; the landlord charged $1,300
  assert.equal($('#checkResult .verdict.over').textContent, '和估算不同：房東收 $1,300，依台電累進費率估算約 $472，多 $828');
  assert.match(out(), /1–240 度：240 度 × 1\.78 元/);
  assert.match(out(), /照帳單平均算常會比估算多一些/);
  assert.match($('#checkResult svg.compare').getAttribute('aria-label'), /估算 \$472/);
  assert.match($('#landlordMsg').value, /我手上沒有台電帳單/);
  assert.equal($('#legalRef'), null);
  setSelect('season', 'summer');
  setSelect('months', '1');
  assert.match(out(), /估算約 \$571/); // 120×1.78 + 140×2.55
  setSelect('season', 'nonSummer');
  setSelect('months', '2');
});

test('Taipower mode with the bill: estimates its amount until typed, then the cap reference appears', () => {
  type('totalKwh', '800');
  assert.equal($('[name="billAmount"]').value, '1815');
  assert.ok($('[name="billAmount"]').classList.contains('auto'));
  assert.match(out(), /依累進費率估算/);
  assert.equal($('#legalRef'), null);
  type('billAmount', '1815');
  assert.equal($('[name="billAmount"]').classList.contains('auto'), false);
  // 260 × 1815 / 800 = 589.875 → $590; landlord charged $1,300
  assert.match($('#checkResult .verdict').textContent, /算出來應為 \$590，多 \$710/);
  assert.match($('#legalRef').textContent, /就等於合法上限/);
});

test('errors block the result', () => {
  type('totalKwh', '100');
  assert.match(out(), /比你的計費度數 260 度還少/);
  assert.equal($('#checkResult .receipt'), null);
});

test('opening a shared check link fills the form and shows the same result', () => {
  window.location.hash = '#c=2&a=1350&u=250&ps=10&m=p&p=5&mo=2&se=n';
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  assert.equal($('[name="charged"]').value, '1350');
  assert.equal($('input[name="mode"]:checked').value, 'price');
  assert.match(out(), /多 \$50/);
});
