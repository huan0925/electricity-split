// Item 7: tenant-first overcharge checker. Expected numbers are worked by hand in the comments.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toCheckInput, checkPrice, verdictText, leaseText, detailLines, landlordMessage, shareText,
  encodeCheck, decodeCheck, isCheckHash,
} from '../src/checker.js';

const raw = (over = {}) => ({ price: '5', usage: '250', totalKwh: '800', billAmount: '1815', months: '2', season: 'nonSummer', lease: 'after', ...over });
const check = (over) => checkPrice(toCheckInput(raw(over)));

test('over the cap: per-kWh excess, max legal price and what this period overpaid', () => {
  const r = check();
  assert.equal(r.verdict, 'over');
  // cap = 1815 / 800 = 2.26875 → max legal 2.26; excess = 5 − 2.26875 = 2.73125 per kWh
  assert.equal(r.cap.maxLegalCents, 226);
  assert.equal(r.excessNum / r.excessDen, 2.73125);
  assert.equal(r.charged, 1250); // 250 × 5
  assert.equal(r.fair, 567); // 250 × 1815 / 800 = 567.1875
  assert.equal(r.overpaid, 683);
  assert.equal(verdictText(r), '每度 5 元，超過這期合法上限 2.26 元');
  const lines = detailLines(r).join('\n');
  assert.match(lines, /當期每度平均電價：\$1,815 ÷ 800 度 = 2\.2688 元（合法上限，取到分 2\.26 元）/);
  assert.match(lines, /每度多收：2\.7313 元/);
  assert.match(lines, /這期約多付 \$683/);
});

test('boundary: a price equal to the average is legal; one cent above it is over', () => {
  assert.equal(checkPrice(toCheckInput(raw({ price: '2.5', usage: '50', totalKwh: '100', billAmount: '250' }))).verdict, 'legal');
  assert.equal(check({ price: '2.26' }).verdict, 'legal'); // 2.26 < 2.26875
  const r = check({ price: '2.27' }); // 2.27 > 2.26875
  assert.equal(r.verdict, 'over');
  assert.equal(r.excessNum, 100);
});

test('only total kWh: the bill is the progressive estimate and is labelled as such', () => {
  const r = check({ billAmount: '' });
  // 800 kWh bimonthly non-summer = 240×1.78 + 420×2.26 + 140×3.13 = 1814.6 → $1,815
  assert.equal(r.reference.total, 1815);
  assert.equal(r.reference.source, 'estimated');
  assert.match(detailLines(r).join('\n'), /約 \$1,815（依累進費率估算，雙月・非夏月）/);
  assert.match(landlordMessage(r), /依台電累進費率估算帳單約 \$1,815/);
  assert.match(landlordMessage(r), /上面帳單金額是我估算的/);
});

test('no bill at all: judged against the typical range, never called illegal outright', () => {
  // 600 kWh → 1240.8 / 600 = 2.068; 2000 kWh → 7298.6 / 2000 = 3.6493 (bimonthly, non-summer)
  const over = check({ totalKwh: '', billAmount: '' });
  assert.equal(over.verdict, 'likelyOver');
  assert.equal(over.range.loKwh, 600);
  assert.equal(over.range.hiKwh, 2000);
  assert.match(detailLines(over).join('\n'), /雙月總用電 600–2,000 度，台電非夏月每度平均約 2\.07–3\.65 元/);
  assert.equal(check({ price: '2', totalKwh: '', billAmount: '' }).verdict, 'likelyLegal');
  assert.equal(check({ price: '3', totalKwh: '', billAmount: '' }).verdict, 'needBill');
  const msg = landlordMessage(over);
  assert.match(msg, /方便拍給我看一下嗎/);
  assert.doesNotMatch(msg, /超過|違法/);
});

test('validation: bad price, zero usage, bill below own usage, amount without kWh', () => {
  const codes = (over) => checkPrice(toCheckInput(raw(over))).errors.map((e) => e.code);
  assert.deepEqual(codes({ price: 'abc' }), ['PRICE']);
  assert.deepEqual(codes({ price: '5.555' }), ['PRICE']);
  assert.deepEqual(codes({ usage: '0' }), ['USAGE']);
  assert.deepEqual(codes({ totalKwh: '200' }), ['TOTAL_KWH']);
  assert.deepEqual(codes({ totalKwh: '' }), ['TOTAL_KWH']);
  assert.deepEqual(codes({ price: '５', usage: '２５０', totalKwh: '８００', billAmount: '1,815' }), []); // full-width IME digits
});

test('lease date changes the wording: after binds, before is not retroactive, unsure explains', () => {
  assert.match(leaseText('after'), /適用這個上限/);
  assert.match(leaseText('before'), /不溯及既往/);
  assert.match(leaseText('unsure'), /請看一下租約的簽約日/);
  const after = landlordMessage(check());
  assert.match(after, /^房東您好/);
  assert.match(after, /113年7月15日起簽訂的租約，每度電費不超過電費單的當期每度平均電價，這期最多約每度 2\.26 元/);
  assert.match(after, /照平均電價約 \$567，目前是 \$1,250/);
  assert.match(after, /如果是我算錯了，也請跟我說，謝謝您！/);
  const before = landlordMessage(check({ lease: 'before' }));
  assert.match(before, /前簽的，新規定不溯及既往；不過想跟您商量/);
  assert.doesNotMatch(before, /最多約每度/);
});

test('the landlord message invites them to the free splitter and links this check', () => {
  const msg = landlordMessage(check(), { toolLink: 'https://x.test/es/', checkLink: 'https://x.test/es/check.html#c=1' });
  assert.match(msg, /免費工具可以直接照台電帳單分攤各房電費：https:\/\/x\.test\/es\/$/m);
  assert.match(msg, /我的核對明細：https:\/\/x\.test\/es\/check\.html#c=1$/m);
  assert.match(shareText(check(), 'L'), /我查了：每度 5 元，超過這期合法上限 2\.26 元。\n30 秒自己查：L/);
});

test('shareable link round-trips the inputs; junk values are dropped', () => {
  const hash = `#${encodeCheck(raw())}`;
  assert.equal(hash, '#c=1&p=5&u=250&tk=800&tb=1815&mo=2&se=n&l=a');
  assert.ok(isCheckHash(hash));
  assert.ok(!isCheckHash('#v=1&a=2'));
  assert.deepEqual(decodeCheck(hash), raw());
  assert.deepEqual(decodeCheck('#c=1&p=<b>&u=9e9&tk=-1&l=zzz'), {
    price: '', usage: '', totalKwh: '', billAmount: '', months: '2', season: 'nonSummer', lease: 'unsure',
  });
  assert.equal(decodeCheck('#v=1'), null);
});
