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

test('per-room message has only that room: amount, kWh, public share, formula; no other rooms', () => {
  const r = computeSplit(input());
  const link = shareUrl(base, roomShareData(r, 1, { periodLabel: '115年10–11月' }));
  const msg = formatRoomMessage(roomView(r, 1, { periodLabel: '115年10–11月' }), { link });
  const lines = msg.split('\n');
  assert.deepEqual(lines.slice(0, 8), [
    '115年10–11月 電費：B',
    '應繳：$624',
    '電表 500 → 750，自用 250 度',
    '公共用電：75 度，3 間平分，每間 25 度',
    '計算：(250 + 25) 度 × $1,815 ÷ 800 度 = 623.91 → $624（尾差 +1）',
    '台電帳單：800 度／$1,815（雙月・非夏月）',
    '每度平均電價：$1,815 ÷ 800 度 = 2.2688 元',
    '收費方式：依台電帳單每度平均電價分攤，未加價。',
  ]);
  assert.equal(lines[8], `明細：${link}`);
  assert.doesNotMatch(msg, /\$510|\$681|【A】|【C】|1,200|275 度/);
});

test('public meter wording and custom price cap check are kept per room', () => {
  const r = computeSplit(input({ totalKwh: null, billAmount: null, publicKwh: 75, mode: 'custom', custom: { pricing: 'flat', flat: '3' } }));
  const msg = formatRoomMessage(roomView(r, 0));
  assert.match(msg, /公共用電：75 度（公共電表），3 間平分，每間 25 度/);
  assert.match(msg, /台電帳單：800 度／約 \$1,815（依累進費率估算/);
  assert.match(msg, /每度收費：3 元（房東自訂，全年同價）/);
  assert.match(msg, /超過上限：每度 3 元高於台電當期每度平均電價 2\.2688 元/);
  assert.doesNotMatch(msg, /本期合計/); // group total belongs to the landlord, not one tenant
  assert.match(msg, /\(200 \+ 25\) 度 × 3 元 = 675 → \$675/);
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
  const msg = formatRoomMessage(a);
  assert.match(msg, /^台電帳單：800 度／\$1,815（雙月）$/m);
  assert.match(msg, /= 491\.33 → \$492（尾差 \+1）/);

  const seasonal = computeSplit(input({ mode: 'custom', custom: { pricing: 'seasonal', summer: '5', nonSummer: '2' } }));
  const seasonalMsg = formatRoomMessage(roomView(seasonal, 0));
  assert.match(seasonalMsg, /^每度收費：2 元（房東自訂，非夏月價）$/m);
  assert.match(seasonalMsg, /^台電帳單：800 度／\$1,815（雙月・非夏月）$/m);

  // A custom link from before `cp` existed still opens and keeps showing the season.
  const old = new URLSearchParams(encodeShare(roomShareData(r, 0)));
  old.delete('cp');
  assert.match(formatRoomMessage(decodeShare(`#${old}`)), /（雙月・非夏月）/);
  // Two above the floor is still a forgery.
  old.set('a', '493');
  assert.equal(decodeShare(`#${old}`).ok, false);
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
  assert.ok(url.startsWith(`${base}#v=1&`));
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
    ['mo', '3'], ['tk', '0'], ['pk', '700'], ['v', '2'], ['n', ''], ['tb', '-5'], ['e', '1.5'], ['n', 'x'.repeat(41)]]) {
    assert.equal(decodeShare(edit(k, v)).ok, false, `${k}=${v}`);
  }
  assert.equal(decodeShare('').ok, false);
  assert.equal(decodeShare('#garbage').ok, false);
});
