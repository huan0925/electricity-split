// Item 7 (Arlo 2026-12-14): the tenant verifies the landlord's amount. Expected numbers worked by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toCheckInput, checkAmount, verdictText, detailLines, landlordMessage, shareText,
  encodeCheck, decodeCheck, isCheckHash,
} from '../src/checker.js';

const raw = (over = {}) => ({
  charged: '1350', usage: '250', publicKwh: '10', mode: 'price', price: '5',
  totalKwh: '', billAmount: '', months: '2', season: 'nonSummer', ...over,
});
const check = (over) => checkAmount(toCheckInput(raw(over)));

test('fixed price: expected = (own + public kWh) × price; the difference is shown in NT$', () => {
  const r = check();
  assert.equal(r.kwh100, 26000);
  assert.equal(r.expected, 1300); // 260 × 5
  assert.equal(r.diff, 50);
  assert.equal(r.verdict, 'over');
  assert.equal(verdictText(r), '不相符：房東收 $1,350，算出來應為 $1,300，多 $50');
  const lines = detailLines(r).join('\n');
  assert.match(lines, /計費度數：250 \+ 10 = 260 度/);
  assert.match(lines, /應收：260 度 × 5 元 = \$1,300/);
  assert.match(lines, /房東收：\$1,350/);
});

test('match, rounding tolerance and undercharge', () => {
  assert.equal(check({ charged: '1300' }).verdict, 'match');
  assert.equal(verdictText(check({ charged: '1300' })), '相符：房東收 $1,300，和算出來的一樣');
  const off1 = check({ charged: '1301' });
  assert.equal(off1.verdict, 'match');
  assert.match(verdictText(off1), /差 \$1 是四捨五入/);
  const under = check({ charged: '1200' });
  assert.equal(under.verdict, 'under');
  assert.equal(verdictText(under), '不相符：房東收 $1,200，算出來應為 $1,300，少 $100');
  // 262.5 kWh × 5 = 1312.5 → $1,313 (half-up)
  assert.equal(check({ publicKwh: '12.5', charged: '1313' }).expected, 1313);
  // public share optional
  assert.equal(check({ publicKwh: '', charged: '1250' }).verdict, 'match');
  assert.doesNotMatch(detailLines(check({ publicKwh: '' })).join('\n'), /公電/);
});

test('Taipower mode: expected = billed kWh × bill average; estimate when the amount is blank', () => {
  const r = check({ mode: 'taipower', charged: '590', totalKwh: '800', billAmount: '1815' });
  assert.equal(r.expected, 590); // 260 × 1815 / 800 = 589.875
  assert.equal(r.verdict, 'match');
  assert.match(detailLines(r).join('\n'), /台電帳單：800 度／\$1,815/);
  assert.doesNotMatch(detailLines(r).join('\n'), /台電每度平均：|上限/); // no average-price calculation line
  assert.match(detailLines(r).join('\n'), /應收：260 度 × 2\.2688 元（台電平均） = \$590/);
  assert.equal(r.estimate, false);
  // 800 kWh bimonthly non-summer = 240×1.78 + 420×2.26 + 140×3.13 = 1814.6 → $1,815
  const est = check({ mode: 'taipower', charged: '700', totalKwh: '800' });
  assert.equal(est.reference.source, 'estimated');
  assert.equal(est.estimate, true);
  assert.equal(est.expected, 590);
  assert.match(detailLines(est).join('\n'), /^台電帳單：800 度$/m); // no estimated-bill amount line
  assert.doesNotMatch(detailLines(est).join('\n'), /約 \$1,815|依累進費率估算|台電每度平均：/);
  assert.match(landlordMessage(est), /我沒有這期台電帳單的實際金額/);
  assert.equal(est.legal, null); // an estimated bill is not the cap
});

test('Taipower mode without any bill: progressive estimate on the tenant\'s own kWh', () => {
  // 260 kWh bimonthly non-summer = 240×1.78 + 20×2.26 = 427.2 + 45.2 = 472.4 → $472
  const r = check({ mode: 'taipower', price: '', charged: '472' });
  assert.ok(r.ok);
  assert.equal(r.reference.source, 'own');
  assert.equal(r.estimate, true);
  assert.equal(r.expected, 472);
  assert.equal(r.verdict, 'match');
  assert.equal(r.legal, null);
  assert.equal(verdictText(r), '接近估算：房東收 $472，依台電累進費率估算約 $472');
  const lines = detailLines(r).join('\n');
  assert.match(lines, /沒有台電帳單：用你的度數依台電累進費率估算（雙月・非夏月）/);
  assert.match(lines, /1–240 度：240 度 × 1\.78 元/);
  assert.match(lines, /241–660 度：20 度 × 2\.26 元/);
  assert.match(lines, /估算：260 度依台電累進費率（雙月・非夏月）估算約 \$472/);
  // fractional public share: 262.5 kWh → 427.2 + 22.5×2.26 = 478.05 → $478
  assert.equal(check({ mode: 'taipower', publicKwh: '12.5', charged: '478' }).expected, 478);
  // single-month summer, 260 kWh: 120×1.78 + 140×2.55 = 213.6 + 357 = 570.6 → $571
  assert.equal(check({ mode: 'taipower', months: '1', season: 'summer', charged: '0' }).expected, 571);
  const over = check({ mode: 'taipower', charged: '1300' });
  assert.equal(verdictText(over), '和估算不同：房東收 $1,300，依台電累進費率估算約 $472，多 $828');
  const msg = landlordMessage(over);
  assert.match(msg, /260 度依台電累進費率（雙月・非夏月）估算約 \$472。/);
  assert.match(msg, /我手上沒有台電帳單，是用台電累進費率估算的/);
});

test('legal cap is computed internally only, and only when the real bill is entered', () => {
  const capped = check({ charged: '1300', totalKwh: '800', billAmount: '1815' });
  assert.equal(capped.verdict, 'match'); // correct amount even though the price is over the average
  assert.equal(capped.legal.overCap, true);
  assert.doesNotMatch(detailLines(capped).join('\n'), /上限|平均/);
  assert.equal(check({ price: '2', charged: '520', totalKwh: '800', billAmount: '1815' }).legal.overCap, false);
  // no bill, or only its kWh: no cap at all
  assert.equal(check().legal, null);
  assert.equal(check({ totalKwh: '800' }).legal, null);
  assert.equal(check({ totalKwh: '800' }).reference, null); // fixed price ignores the bill for the amount
});

test('validation', () => {
  const codes = (over) => checkAmount(toCheckInput(raw(over))).errors.map((e) => e.code);
  assert.deepEqual(codes({ charged: 'abc' }), ['CHARGED']);
  assert.deepEqual(codes({ price: '5.555' }), ['PRICE']);
  assert.deepEqual(codes({ publicKwh: '1.234' }), ['PUBLIC']);
  assert.deepEqual(codes({ mode: 'taipower' }), []); // the whole meter's bill is optional
  assert.deepEqual(codes({ mode: 'taipower', price: '', totalKwh: '800' }), []); // price not needed
  assert.deepEqual(codes({ mode: 'taipower', billAmount: '1815' }), ['TOTAL_KWH']);
  assert.deepEqual(codes({ totalKwh: '200' }), ['TOTAL_KWH']); // below own 260 kWh
  assert.deepEqual(codes({ billAmount: '1815' }), ['TOTAL_KWH']);
  assert.deepEqual(codes({ usage: '0', publicKwh: '' }), ['USAGE']);
  assert.deepEqual(codes({ charged: '１,３５０', usage: '２５０', price: '５' }), []); // full-width IME digits
});

test('the landlord message asks politely and shows the working', () => {
  const msg = landlordMessage(check(), { toolLink: 'https://x.test/es/', checkLink: 'https://x.test/es/check.html#c=2' });
  assert.match(msg, /^房東您好/);
  assert.match(msg, /這期收我 \$1,350；我自己算了一下：我的電表 250 度＋公電分攤 10 度，260 度 × 5 元 = \$1,300。/);
  assert.match(msg, /兩邊差了 \$50，想請您幫我看一下/);
  assert.match(msg, /如果是我算錯了，也請跟我說，謝謝您！/);
  assert.doesNotMatch(msg, /違法|合法|上限|超過/);
  assert.match(msg, /我的核對明細：https:\/\/x\.test\/es\/check\.html#c=2$/m);
  assert.match(msg, /分攤各房電費：https:\/\/x\.test\/es\/$/m);
  assert.match(landlordMessage(check({ charged: '1200' })), /少了 \$100，怕您算錯吃虧/);
  assert.match(shareText(check(), 'L'), /^我核對了這期電費：不相符：房東收 \$1,350，算出來應為 \$1,300，多 \$50。\n30 秒自己核對：L/);
});

test('shareable link round-trips the inputs; junk values are dropped', () => {
  const r = raw({ mode: 'taipower', totalKwh: '800', billAmount: '1815', publicKwh: '12.5' });
  const hash = `#${encodeCheck(r)}`;
  assert.equal(hash, '#c=2&a=1350&u=250&ps=12.5&m=t&p=5&tk=800&tb=1815&mo=2&se=n');
  assert.ok(isCheckHash(hash));
  assert.ok(!isCheckHash('#c=1&p=5'));
  assert.deepEqual(decodeCheck(hash), r);
  assert.deepEqual(decodeCheck('#c=2&a=<b>&u=9e9&ps=-1&m=zzz'), {
    charged: '', usage: '', publicKwh: '', mode: 'price', price: '', totalKwh: '', billAmount: '', months: '2', season: 'nonSummer',
  });
  assert.equal(decodeCheck('#v=1'), null);
});
