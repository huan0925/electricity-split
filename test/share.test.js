import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeSplit } from '../src/calc.js';
import {
  roomShareData, encodeShare, shareUrl, decodeShare, isShareHash, roomView, formatRoomMessage,
} from '../src/share.js';

const input = (over = {}) => ({
  months: 2, season: 'nonSummer', totalKwh: 800, billAmount: 1815, publicKwh: null, mode: 'taipower',
  custom: { pricing: 'flat', flat: '5' },
  rooms: [{ name: 'A', prev: 1000, curr: 1200 }, { name: 'B', prev: 500, curr: 750 }, { name: 'C', prev: 0, curr: 275 }],
  ...over,
});
const base = 'https://example.test/electricity-split/';
const hashOf = (url) => url.slice(url.indexOf('#'));

test('round trip: every room decodes to its own amount, readings and rounding adjustment', () => {
  const r = computeSplit(input());
  r.rooms.forEach((room, i) => {
    const v = decodeShare(hashOf(shareUrl(base, roomShareData(r, i))));
    assert.equal(v.ok, true);
    assert.equal(v.room.name, room.name);
    assert.equal(v.room.amount, room.amount);
    assert.equal(v.room.kwh, room.kwh);
    assert.equal(v.room.adjustment, room.adjustment);
    assert.equal(v.room.rawNum / v.room.rawDen, room.raw);
  });
});

const BILL = /1,815|800 度|台電帳單：|平均電價：|上限|約 \$/;

test('per-room message: own kWh, public share, per-kWh price, own amount; no building bill, no other rooms', () => {
  const r = computeSplit(input());
  const link = shareUrl(base, roomShareData(r, 1, { periodLabel: '115年10–11月' }));
  const msg = formatRoomMessage(roomView(r, 1, { periodLabel: '115年10–11月' }), { link });
  assert.deepEqual(msg.split('\n'), [
    '115年10–11月 電費：B',
    '應繳：$624',
    '電表 500 → 750，自用 250 度',
    '公共用電：75 度，3 間平分，每間 25 度',
    '每度電價：2.2688 元（依台電帳單每度平均電價分攤，未加價）',
    '計算：(250 + 25) 度 × 2.2688 元 ≈ 623.91 → $624（尾差 +1）',
    `明細：${link}`,
    '※ 本工具僅供試算參考，不構成法律意見，實際應以台電帳單及契約為準。',
  ]);
  assert.doesNotMatch(msg.replace(link, ''), BILL);
  assert.doesNotMatch(msg, /\$510|\$681|【A】|【C】|1,200|275 度/);
});

test('the link carries the price as a reduced fraction, never the bill total or the building kWh', () => {
  const r = computeSplit(input());
  const params = new URLSearchParams(encodeShare(roomShareData(r, 0)));
  assert.equal(params.get('pn'), '363'); // 1815 / 800 = 363 / 160
  assert.equal(params.get('pd'), '160');
  for (const k of ['tb', 'tk', 'mo', 'est']) assert.equal(params.has(k), false, k);
  assert.doesNotMatch(String(params), /1815|=800(&|$)/);
});

test('an exact Taipower price shows "="', () => {
  const r = computeSplit(input({ billAmount: 1800 })); // 1800 / 800 = 2.25
  assert.match(formatRoomMessage(roomView(r, 0)), /^計算：\(200 \+ 25\) 度 × 2\.25 元 = 506\.25 → \$506$/m);
});

test('custom price: the landlord\'s price only; no cap check and no bill estimate for the tenant', () => {
  const r = computeSplit(input({ totalKwh: null, billAmount: null, publicKwh: 75, mode: 'custom', custom: { pricing: 'flat', flat: '3' } }));
  assert.equal(r.compliance.overcharge, true); // the landlord still sees this on their own page
  const msg = formatRoomMessage(roomView(r, 0));
  assert.match(msg, /公共用電：75 度（公共電表），3 間平分，每間 25 度/);
  assert.match(msg, /^每度收費：3 元（房東自訂，全年同價）$/m);
  assert.match(msg, /^計算：\(200 \+ 25\) 度 × 3 元 = 675 → \$675$/m);
  assert.doesNotMatch(msg, BILL);
  assert.doesNotMatch(encodeShare(roomShareData(r, 0)), /(^|&)(tb|tk)=/);
});

test('custom links round-trip the largest-remainder +1 and the pricing kind', () => {
  // charge 800 × 2.2 = 1760; C 280 → public 70: A 491.33 → $492 (尾差 +1), B $601, C $667
  const rooms = input().rooms.map((x) => ({ ...x }));
  rooms[2].curr = 280;
  const r = computeSplit(input({ rooms, mode: 'custom', custom: { pricing: 'flat', flat: '2.2' } }));
  const a = roomView(r, 0);
  assert.equal(a.ok, true);
  assert.equal(a.room.amount, 492);
  assert.equal(a.room.adjustment, 1);
  assert.equal(a.customPricing, 'flat');
  assert.match(formatRoomMessage(a), /= 491\.33 → \$492（尾差 \+1）/);

  const seasonal = computeSplit(input({ mode: 'custom', custom: { pricing: 'seasonal', summer: '5', nonSummer: '2' } }));
  assert.match(formatRoomMessage(roomView(seasonal, 0)), /^每度收費：2 元（房東自訂，非夏月價）$/m);

  const p = new URLSearchParams(encodeShare(roomShareData(r, 0)));
  p.set('a', '493'); // two above the floor is a forgery
  assert.equal(decodeShare(`#${p}`).ok, false);
});

test('v=1 links already sent still open, showing the price but not the bill they carried', () => {
  const v1 = '#v=1&p=&n=B&s=500&e=750&pk=75&pm=0&rc=3&tk=800&tb=1815&est=0&mo=2&se=n&m=t&pc=0&cp=f&a=624';
  const v = decodeShare(v1);
  assert.equal(v.ok, true);
  const msg = formatRoomMessage(v);
  assert.match(msg, /^計算：\(250 \+ 25\) 度 × 2\.2688 元 ≈ 623\.91 → \$624（尾差 \+1）$/m);
  assert.doesNotMatch(msg, BILL);
  // Custom v=1 link from before `cp` existed: seasonal pricing.
  const c1 = decodeShare('#v=1&p=&n=A&s=1000&e=1200&pk=75&pm=0&rc=3&tk=800&tb=1815&est=0&mo=2&se=n&m=c&pc=220&a=495');
  assert.equal(c1.ok, true);
  assert.equal(c1.customPricing, 'seasonal');
  for (const bad of [v1.replace('a=624', 'a=100'), v1.replace('mo=2', 'mo=3'), v1.replace('tk=800', 'tk=0'), v1.replace('pk=75', 'pk=700')]) {
    assert.equal(decodeShare(bad).ok, false, bad);
  }
});

test('fractional public share and URL-unsafe names survive encoding', () => {
  const r = computeSplit(input({ totalKwh: 726, billAmount: 1650, rooms: [{ name: '雅房 #1 & 2?', prev: 0, curr: 400 }, { name: 'B', prev: 0, curr: 325 }] }));
  const v = decodeShare(hashOf(shareUrl(base, roomShareData(r, 0))));
  assert.equal(v.ok, true);
  assert.equal(v.room.name, '雅房 #1 & 2?');
  assert.match(formatRoomMessage(v), /每間 0\.5 度/);
});

test('shareUrl drops the base query and fragment; isShareHash detects shared links', () => {
  const r = computeSplit(input());
  const url = shareUrl(`${base}?x=1#old`, roomShareData(r, 0));
  assert.ok(url.startsWith(`${base}#v=2&`));
  assert.equal(isShareHash(hashOf(url)), true);
  assert.equal(isShareHash(''), false);
  assert.equal(isShareHash('#top'), false);
});

test('tampered or malformed links are rejected', () => {
  const r = computeSplit(input());
  const good = encodeShare(roomShareData(r, 0));
  const edit = (k, v) => { const p = new URLSearchParams(good); p.set(k, v); return `#${p}`; };
  assert.equal(decodeShare(`#${good}`).ok, true);
  for (const [k, v] of [['a', '100'], ['a', '512'], ['s', '1300'], ['rc', '0'], ['rc', '11'], ['m', 'x'], ['se', 'w'],
    ['pn', '400'], ['pd', '0'], ['pd', '150'], ['pk', '700'], ['v', '3'], ['n', ''], ['pn', '-5'], ['e', '1.5'], ['n', 'x'.repeat(41)]]) {
    assert.equal(decodeShare(edit(k, v)).ok, false, `${k}=${v}`);
  }
  assert.equal(decodeShare('').ok, false);
  assert.equal(decodeShare('#garbage').ok, false);
});
