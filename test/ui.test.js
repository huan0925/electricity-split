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

const stepState = () => [...doc.querySelectorAll('#progress li')].map((li) => (
  li.getAttribute('aria-current') === 'step' ? 'current' : li.classList.contains('done') ? 'done' : li.classList.contains('locked') ? 'locked' : 'todo'));

test('step progress: only step 1 is open before a billing method is picked', () => {
  assert.deepEqual(stepState(), ['current', 'locked', 'locked', 'locked']);
});

test('step 2 for Taipower shows only bill inputs, no custom price fields', () => {
  choose('mode', 'taipower');
  assert.ok(shown('#step2'));
  assert.ok(shown('#step3'));
  assert.ok(shown('#results'));
  assert.equal(shown('#customFields'), false);
  assert.equal($('#step2Title').textContent, '台電帳單');
  assert.equal($('#step2 .step-num').textContent, '2');
  assert.match($('#billAmountHint').textContent, /每度平均電價分攤/);
  assert.match(results(), /即時顯示/);
});

test('step progress: picking a method moves on to the bill', () => {
  assert.deepEqual(stepState(), ['done', 'current', 'todo', 'todo']);
});

test('custom price: the year-round vs seasonal choice sits in step 1 with the billing method', () => {
  choose('mode', 'custom');
  assert.ok(shown('#customFields'));
  assert.equal($('#customFields').closest('section').id, 'step1');
  assert.equal($('[name="pricing"]').closest('section').id, 'step1');
  assert.equal($('[name="pricing"]:checked').value, 'flat');
  assert.ok(shown('#flatPrice'));
  assert.equal(shown('#seasonalPrice'), false);
});

test('season picker shows only for seasonal custom prices (and always in Taipower mode)', () => {
  assert.equal(shown('#seasonField'), false); // custom + year-round
  choose('pricing', 'seasonal');
  assert.ok(shown('#seasonField'));
  assert.ok(shown('#seasonalPrice'));
  choose('pricing', 'flat');
  assert.equal(shown('#seasonField'), false);
  choose('mode', 'taipower');
  assert.ok(shown('#seasonField'));
  choose('mode', 'custom');
});

test('custom step 2: charge total in the kWh row, Taipower bill in its own labelled cap-check block', () => {
  assert.equal($('#step2Title').textContent, '用電度數與應收總額');
  assert.ok(shown('#chargeField'));
  assert.ok($('[name="chargeAmount"]').readOnly);
  assert.equal($('[name="chargeAmount"]').closest('.row').id, 'kwhRow');
  assert.ok(shown('#capCheck'));
  assert.equal($('[name="billAmount"]').closest('#capCheck'), $('#capCheck'));
  assert.equal($('#billAmountHint').parentElement.id, 'capCheck');
  assert.match($('#capCheck h3').textContent, /合法上限檢查：台電帳單/);
  assert.match($('#billAmountLabel').textContent, /台電帳單金額 NT\$（只用來檢查上限）/);
  assert.match($('#billAmountHint').textContent, /不影響各房收費/);
});

test('Taipower step 2 is unchanged: bill amount back beside total kWh, no charge field or cap block', () => {
  choose('mode', 'taipower');
  assert.equal(shown('#customFields'), false);
  assert.equal(shown('#chargeField'), false);
  assert.equal(shown('#capCheck'), false);
  assert.equal($('#step2Title').textContent, '台電帳單');
  assert.equal($('#billAmountLabel').textContent, '帳單金額 NT$');
  const row = $('#kwhRow');
  assert.deepEqual([...row.querySelectorAll('input')].map((i) => i.name), ['totalKwh', 'chargeAmount', 'billAmount']);
  assert.equal(row.nextElementSibling, $('#billAmountHint')); // right under the row, as before
  assert.match($('#billAmountHint').textContent, /每度平均電價分攤/);
});

test('Taipower mode end to end: reconciles to the bill and builds the LINE message', async () => {
  $('[name="season"]').value = 'nonSummer';
  type($('[name="periodLabel"]'), '115年10–11月');
  type($('[name="totalKwh"]'), '800');
  type($('[name="billAmount"]'), '1815');
  fillRooms([['A', '1000', '1200'], ['B', '500', '750'], ['C', '0', '275']]);

  assert.match(results(), /合計 \$1,815 ＝ 台電帳單 \$1,815/);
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
  assert.deepEqual(cards.map((c) => [c.querySelector('.name').textContent, c.querySelector('.money').textContent]),
    [['A', '$510'], ['B', '$624'], ['C', '$681']]);
  const b = cards[1];
  const msg = b.querySelector('textarea').value;
  assert.match(msg, /^115年10–11月 電費：B\n應繳：\$624/);
  assert.doesNotMatch(msg, /\$510|\$681/);
  const link = b.querySelector('.room-link').value;
  assert.ok(link.startsWith('https://example.test/#v=2&'));
  assert.ok(msg.includes(`明細：${link}`));
  // The building bill stays with the landlord: not in the tenant's message, not in their link.
  assert.doesNotMatch(msg, /1,815|800 度|台電帳單：|平均電價：/);
  assert.doesNotMatch(link, /[?&#](tb|tk)=/);
  assert.match(msg, /^每度電價：2\.2688 元/m);
  assert.ok($('#lineAll').value.includes('【A】$510'));

  [...b.querySelectorAll('button')].find((x) => x.textContent.includes('複製訊息')).click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(copied.at(-1), msg);
  [...b.querySelectorAll('button')].find((x) => x.textContent.includes('複製連結')).click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(copied.at(-1), link);
  assert.match(b.textContent, /已複製連結/);
});

test('result visuals: step 4 current, big total, usage bar, room cards with share, tier staircase', () => {
  assert.deepEqual(stepState(), ['done', 'done', 'done', 'current']);
  assert.equal($('.hero-amount').textContent, '$1,815');
  assert.equal(doc.querySelectorAll('.stack span').length, 4); // 3 rooms + public
  assert.match($('.stack').getAttribute('aria-label'), /A 200 度，B 250 度，C 275 度，公共 75 度/);
  const cards = [...doc.querySelectorAll('.room-card')];
  assert.deepEqual(cards.map((c) => c.querySelector('.money').textContent), ['$510', '$624', '$681']);
  assert.match(cards[1].textContent, /自用 250 度 ＋ 公共 25 度・佔本期 34%/);
  assert.notEqual(cards[0].style.getPropertyValue('--room-color'), cards[1].style.getPropertyValue('--room-color'));
  const chart = $('.tier-chart');
  assert.equal(chart.querySelectorAll('rect').length, 3); // 240 + 420 + 140 kWh
  assert.match(chart.getAttribute('aria-label'), /240 度 × 1\.78 元，420 度 × 2\.26 元，140 度 × 3\.13 元；平均每度 2\.2688 元/);
  assert.ok(chart.querySelector('.avg-line'));
  assert.equal(chart.querySelector('.price-line'), null); // no landlord price in Taipower mode
});

// Arlo: step 3 is a plain list of room cards (the house cross-section capped rooms per floor).
test('step 3: every room is its own visible card with colour, readings, kWh and a remove button; public kWh below', () => {
  assert.equal($('#house'), null);
  assert.equal($('#corridor'), null);
  const rows = [...doc.querySelectorAll('#rooms .room')];
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => !r.hidden));
  assert.deepEqual(rows.map((r) => r.querySelector('.kwh').textContent), ['本期用電 200 度', '本期用電 250 度', '本期用電 275 度']);
  assert.ok(rows.every((r) => r.querySelector('[data-f="prev"]') && r.querySelector('[data-f="curr"]') && r.querySelector('.remove svg')));
  const colors = rows.map((r) => r.style.getPropertyValue('--room-color'));
  assert.equal(new Set(colors).size, 3);
  assert.ok(colors.every(Boolean));
  assert.equal($('[name="publicKwh"]').closest('.public').hidden, false);
  assert.equal($('[name="publicKwh"]').value, '75');
});

// Arlo's redesign: room rows carry a colour dot, and step 3 shows the bill's kWh as one proportion bar.
test('step 3: each room row has a colour dot and the bill proportion bar splits total kWh into rooms + public', () => {
  const dots = [...doc.querySelectorAll('#rooms .room .room-dot')];
  assert.equal(dots.length, 3);
  const bar = $('#billBar');
  assert.equal(bar.hidden, false);
  assert.match(bar.querySelector('.bill-bar-head').textContent, /800 度/);
  assert.equal(bar.querySelectorAll('.bar span').length, 4); // 3 rooms + public
  assert.equal(bar.querySelector('.bar').getAttribute('aria-label'), '帳單 800 度：A 200 度，B 250 度，C 275 度，公共 75 度');
  assert.equal(bar.querySelector('.bar span').style.width, '25%');
});

// Arlo: no compliance stamp; per-room LINE sharing comes right after the receipt; the Taipower tier
// calculation is supplementary, collapsed at the end.
test('result: receipt without a stamp, then the per-room LINE section, Taipower tiers collapsed last', () => {
  const receipt = $('#results .receipt');
  assert.ok(receipt);
  assert.ok(receipt.querySelector('.hero-amount'));
  assert.equal(receipt.querySelectorAll('.room-card').length, 3);
  assert.equal(doc.querySelector('.stamp'), null);
  assert.equal($('.banner.warn'), null);
  const sections = [...$('#results').children];
  const at = (sel) => sections.findIndex((el) => el.matches(sel));
  assert.equal(at('.share-panel'), at('.receipt-wrap') + 1, 'LINE section directly after the receipt');
  assert.equal($('.share-panel h3').textContent, '傳給每位房客');
  const tiers = $('#results > details.tiers');
  assert.ok(tiers, 'tier calculation is a collapsible <details>');
  assert.equal(tiers.open, false);
  assert.equal(sections.at(-1), tiers, 'tier calculation is last');
  assert.match(tiers.querySelector('summary').textContent, /^參考：台電帳單怎麼算出來的/);
  const room = $('.room-share');
  assert.equal(room.querySelector('a.line-btn').textContent, '用 LINE 傳給 A');
  assert.match(room.querySelector('.share-kwh').textContent, /自用 200 度 ＋ 公共 25 度/);
});

test('LINE buttons open LINE share with exactly the copied message', () => {
  const card = doc.querySelectorAll('#results .room-share')[1];
  const a = card.querySelector('a.line-btn');
  const url = new URL(a.href);
  assert.equal(url.origin + url.pathname, 'https://line.me/R/share');
  assert.equal(url.searchParams.get('text'), card.querySelector('textarea').value);
  assert.equal(new URL($('.combined a.line-btn').href).searchParams.get('text'), $('#lineAll').value);
});

/** Clicks a LINE button; returns whether the link's own navigation was cancelled. */
function clickLine(a) {
  let prevented = null;
  const spy = (e) => { prevented = e.defaultPrevented; e.preventDefault(); }; // jsdom cannot navigate
  doc.addEventListener('click', spy, { once: true });
  a.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  return prevented;
}

test('on a phone, LINE buttons open the share sheet with the message (Web Share API)', async () => {
  const shared = [];
  window.matchMedia = (q) => ({ matches: q === '(pointer: coarse)' });
  window.navigator.share = async (data) => { shared.push(data); };
  try {
    const card = doc.querySelectorAll('#results .room-share')[1];
    assert.equal(clickLine(card.querySelector('a.line-btn')), true, 'no new tab to LINE\'s web page');
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(shared, [{ text: card.querySelector('textarea').value }]);
  } finally {
    delete window.matchMedia;
    delete window.navigator.share;
  }
});

test('on a desktop, LINE buttons follow line.me/R/share in a new tab', () => {
  window.navigator.share = async () => { throw new Error('must not be called'); };
  try {
    const a = $('.room-share a.line-btn');
    assert.equal(a.getAttribute('target'), '_blank');
    assert.equal(clickLine(a), false);
  } finally {
    delete window.navigator.share;
  }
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
  assert.match(results(), /合計 \$3,067 ＝ 台電帳單 \$3,067/);

  type(bill, '1900'); // actual bill differs → manual override wins and is no longer auto
  assert.equal(bill.classList.contains('auto'), false);
  assert.equal($('[data-tag-for="billAmount"]').hidden, true);
  type($('[name="totalKwh"]'), '810');
  assert.equal(bill.value, '1900');
  assert.match(results(), /合計 \$1,900 ＝ 台電帳單 \$1,900/);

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
  assert.match(results(), /合計 \$1,815 ＝ 台電帳單 \$1,815/);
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
  // 800 kWh × $5 = $4,000 is what the rooms pay; the $1,815 Taipower bill is only the cap
  assert.equal($('[name="chargeAmount"]').value, '4000');
  assert.equal($('[data-tag-for="chargeAmount"]').hidden, false);
  assert.equal($('[name="billAmount"]').value, '1815');
  assert.match(results(), /本期應收總額800 度 × 5 元 = \$4,000/);
  assert.match(results(), /台電帳單金額（檢查上限用）\$1,815/);
  assert.match(results(), /合計 \$4,000 ＝ 800 度 × 5 元 = \$4,000（台電帳單 \$1,815，差額 \+\$2,185）/);
  assert.match($('#lineAll').value, /^應收總額：800 度 × 5 元 = \$4,000$/m);
  const warn = $('.banner.warn');
  assert.ok(warn, 'warning banner shown');
  assert.match(warn.textContent, /每度 5 元高於台電當期每度平均電價 2\.2688 元（每度多收 2\.7313 元），本期合計比帳單多收 \$2,185/);
  assert.match(warn.textContent, /每度最高可收 2\.26 元/);
  assert.match(warn.querySelector('.banner-title').textContent, /^注意：每度價格超過合法上限/);
  assert.equal(warn.nextElementSibling, $('#results .receipt-wrap'), 'warning sits above the receipt');
  assert.equal(doc.querySelector('.stamp'), null);
});

test('overcharge note offers a one-tap fix to the legal max, and the chart shows the price line', () => {
  const chart = $('.tier-chart');
  assert.match(chart.querySelector('.price-text').textContent, /你的價格 5 元／度/);
  const fix = $('.banner.warn button');
  assert.match(fix.textContent, /改成每度 2\.26 元（合法上限）/);
  fix.click();
  assert.equal($('[name="flat"]').value, '2.26');
  assert.equal($('.banner.warn'), null);
  assert.match($('.compliance-ok').textContent, /^符合上限：每度 2\.26 元/);
  type($('[name="flat"]'), '5');
  assert.ok($('.banner.warn'));
});

test('custom mode: the Taipower bill changes only the cap check, never what rooms pay', () => {
  const bill = $('[name="billAmount"]');
  type(bill, '4000'); // cap 4000 / 800 = 5 → $5 is now allowed
  assert.equal($('.banner.warn'), null);
  assert.match($('.compliance-ok').textContent, /符合上限：每度 5 元 ≤ 台電當期每度平均電價 5 元/);
  assert.match($('#lineAll').value, /【A】\$1,125/);
  assert.equal($('[name="chargeAmount"]').value, '4000');
  type(bill, ''); // back to the estimate
  assert.equal(bill.value, '1815');
  assert.match($('#lineAll').value, /台電帳單：800 度／約 \$1,815（依累進費率估算，雙月・非夏月）/);
  type(bill, '1815');
  assert.match($('#lineAll').value, /^台電帳單：800 度／\$1,815（雙月）$/m); // year-round: no season claimed
});

test('custom price at the legal max shows compliance instead', () => {
  type($('[name="flat"]'), '2.26');
  assert.equal($('[name="chargeAmount"]').value, '1808'); // 800 × 2.26
  assert.equal($('.banner.warn'), null);
  assert.match($('.compliance-ok').textContent, /符合上限：每度 2\.26 元 ≤ 台電當期每度平均電價 2\.2688 元/);
  assert.equal(doc.querySelector('.stamp'), null);
});

test('switching method keeps entered data; a leftover custom price never affects Taipower amounts', () => {
  choose('mode', 'taipower');
  assert.equal($('.banner.warn'), null);
  assert.equal($('.compliance-ok'), null);
  assert.match(results(), /合計 \$1,815 ＝ 台電帳單 \$1,815/);
  assert.match($('#lineAll').value, /【A】\$510/);
  choose('mode', 'custom');
  assert.equal($('[name="flat"]').value, '2.26');
  assert.match($('.compliance-ok').textContent, /每度 2\.26 元/);
});

test('seasonal pricing toggles inputs and uses the season price', () => {
  choose('pricing', 'seasonal');
  assert.equal($('#seasonalPrice').hidden, false);
  assert.equal($('#flatPrice').hidden, true);
  assert.equal($('[name="chargeAmount"]').value, ''); // no seasonal prices yet
  type($('[name="summer"]'), '5.5');
  type($('[name="nonSummer"]'), '2');
  assert.match($('#lineAll').value, /每度收費：2 元（房東自訂，非夏月價）/);
  assert.equal($('[name="chargeAmount"]').value, '1600'); // 800 × 2
  const season = $('[name="season"]');
  season.value = 'summer';
  season.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.equal($('[name="chargeAmount"]').value, '4400'); // 800 × 5.5
  assert.match($('#lineAll').value, /每度收費：5\.5 元（房東自訂，夏月價）/);
  season.value = 'nonSummer';
  season.dispatchEvent(new window.Event('change', { bubbles: true }));
});

test('invalid readings show an error, not a result', () => {
  const room = doc.querySelectorAll('#rooms .room')[0];
  type(room.querySelector('[data-f="curr"]'), '900');
  assert.match(results(), /A：本期讀數不可小於上期讀數/);
  assert.equal($('#lineAll'), null);
  assert.deepEqual(stepState(), ['done', 'done', 'current', 'todo']);
});

test('add / remove rooms: no upper limit, new room gets focus, removing keeps the rest', () => {
  for (let i = 0; i < 17; i++) $('#addRoom').click();
  const rows = () => [...doc.querySelectorAll('#rooms .room')];
  assert.equal(rows().length, 20);
  assert.equal($('#addRoom').disabled, false);
  assert.ok(rows().every((r) => !r.hidden));
  assert.equal(doc.activeElement, rows()[19].querySelector('[data-f="prev"]'));
  assert.equal(rows()[19].querySelector('[data-f="name"]').placeholder, '房間20');
  fillRooms([['A', '1000', '1200'], ['B', '500', '750'], ['C', '0', '275'], ...Array.from({ length: 17 }, (_, i) => [`R${i + 4}`, '5', '5'])]);
  assert.equal(doc.querySelectorAll('#results .room-card').length, 20);
  rows()[1].querySelector('.remove').click();
  assert.equal(rows().length, 19);
  assert.equal(rows()[1].querySelector('[data-f="name"]').value, 'C');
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
