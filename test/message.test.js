import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeSplit } from '../src/calc.js';
import { formatLineMessage } from '../src/message.js';

// Arlo 2026-12-14: no legal cap, no average-price line, no over-cap text, no estimated-bill line.
const HIDDEN = /上限|每度平均電價：|估算|多收|113年|約 \$/;

const input = (over = {}) => ({
  months: 2,
  season: 'nonSummer',
  totalKwh: 800,
  billAmount: 1815,
  mode: 'taipower',
  custom: { pricing: 'flat', flat: '5' },
  rooms: [
    { name: 'A', prev: 1000, curr: 1200 },
    { name: 'B', prev: 500, curr: 750 },
    { name: 'C', prev: 0, curr: 275 },
  ],
  ...over,
});

test('Taipower mode message shows bill, public share, per-room formula and reconciliation', () => {
  const msg = formatLineMessage(computeSplit(input()), { periodLabel: '115年10–11月' });
  const expectLines = [
    '115年10–11月 電費分攤',
    '台電帳單：800 度／$1,815（雙月・非夏月）',
    '公共用電：800 − 725 = 75 度，3 間平分，每間 25 度',
    '【A】$510',
    '  電表 1,000 → 1,200，自用 200 度',
    '  (200 + 25) 度 × $1,815 ÷ 800 度 = 510.47 → $510',
    '【B】$624',
    '  (250 + 25) 度 × $1,815 ÷ 800 度 = 623.91 → $624（尾差 +1）',
    '【C】$681',
    '合計 $1,815 ＝ 台電帳單 $1,815',
    '收費方式：依台電帳單每度平均電價分攤，未加價。',
  ];
  const lines = msg.split('\n');
  for (const l of expectLines) assert.ok(lines.includes(l), `missing line: ${l}\n---\n${msg}`);
  assert.match(msg, /查核日 2026-12-13/);
  assert.match(msg, /僅供試算參考/);
  assert.doesNotMatch(msg, HIDDEN);
});

test('custom year-round message: no bill amount, no cap line', () => {
  const msg = formatLineMessage(computeSplit(input({ mode: 'custom', custom: { pricing: 'flat', flat: '2.2' } })), {});
  const lines = msg.split('\n');
  assert.equal(lines[0], '電費分攤');
  for (const l of [
    '台電帳單：800 度（雙月）', // year-round price: no season was picked, none is claimed
    '每度收費：2.2 元（房東自訂，全年同價）',
    '應收總額：800 度 × 2.2 元 = $1,760',
    '【A】$495',
    '  (200 + 25) 度 × 2.2 元 = 495 → $495',
    '合計 $1,760 ＝ 800 度 × 2.2 元 = $1,760',
  ]) assert.ok(lines.includes(l), `missing line: ${l}\n---\n${msg}`);
  assert.doesNotMatch(msg, HIDDEN);
  assert.doesNotMatch(msg, /1,815/);
});

test('custom price over the average: no warning, the cap is still computed internally', () => {
  const msg = formatLineMessage(computeSplit(input({ mode: 'custom', custom: { pricing: 'flat', flat: '5' } })), {});
  const lines = msg.split('\n');
  for (const l of [
    '應收總額：800 度 × 5 元 = $4,000',
    '合計 $4,000 ＝ 800 度 × 5 元 = $4,000',
  ]) assert.ok(lines.includes(l), `missing line: ${l}\n---\n${msg}`);
  assert.doesNotMatch(msg, HIDDEN);
  const r = computeSplit(input({ mode: 'custom', custom: { pricing: 'flat', flat: '5' } }));
  assert.equal(r.compliance.overcharge, true);
  assert.equal(r.cap.maxLegalCents, 226);
});

test('seasonal price label, estimated bill, fractional public share', () => {
  const r = computeSplit(input({
    season: 'summer',
    months: 1,
    billAmount: null,
    mode: 'custom',
    custom: { pricing: 'seasonal', summer: '5.5', nonSummer: '4' },
    rooms: [
      { name: 'A', prev: 0, curr: 200 },
      { name: 'B', prev: 0, curr: 250 },
      { name: 'C', prev: 0, curr: 280 },
    ],
  }));
  const lines = formatLineMessage(r, {}).split('\n');
  for (const l of [
    '台電帳單：800 度（單月・夏月）',
    '每度收費：5.5 元（房東自訂，夏月價）',
    '公共用電：800 − 730 = 70 度，3 間平分，每間 23.33 度',
    // 800 × 5.5 = $4,400; raw 1,228.33 / 1,503.33 / 1,668.33 floor to 4,399, the tie gives +1 to A
    '應收總額：800 度 × 5.5 元 = $4,400',
    '  (200 + 23.33) 度 × 5.5 元 = 1,228.33 → $1,229（尾差 +1）',
    '合計 $4,400 ＝ 800 度 × 5.5 元 = $4,400',
  ]) assert.ok(lines.includes(l), `missing line: ${l}\n---\n${lines.join('\n')}`);
  assert.doesNotMatch(lines.join('\n'), HIDDEN);
});

test('formatter refuses invalid results', () => {
  assert.equal(formatLineMessage(computeSplit(input({ totalKwh: 0 })), {}), '');
});

test('blank period label does not leave a double space', () => {
  const msg = formatLineMessage(computeSplit(input()), { periodLabel: '   ' });
  assert.equal(msg.split('\n')[0], '電費分攤');
});

test('overcharge where rounding keeps the total at the bill: computed, never shown', () => {
  // cap 30/30 = 1.00; price 1.01 → each room 10.1 → $10; collected $30 = bill
  const r = computeSplit(input({
    totalKwh: 30, billAmount: 30, mode: 'custom', custom: { pricing: 'flat', flat: '1.01' },
    rooms: [{ name: 'A', prev: 0, curr: 10 }, { name: 'B', prev: 0, curr: 10 }, { name: 'C', prev: 0, curr: 10 }],
  }));
  assert.equal(r.compliance.overcharge, true);
  assert.equal(r.collectedMinusReference, 0);
  const msg = formatLineMessage(r, {});
  assert.doesNotMatch(msg, HIDDEN);
});

test('message disclaimer matches the spec wording', () => {
  assert.match(formatLineMessage(computeSplit(input()), {}), /本工具僅供試算參考，不構成法律意見，實際應以台電帳單及契約為準。/);
});

test('public kWh from a public meter: message names the meter and how the total was derived', () => {
  const msg = formatLineMessage(computeSplit(input({ totalKwh: null, publicKwh: 75 })));
  assert.match(msg, /^公共用電：75 度（公共電表；總度數 = 各房 725 \+ 公共 75 = 800 度），3 間平分，每間 25 度$/m);
  assert.match(msg, /^【C】\$681$/m);
  assert.match(msg, /^  \(275 \+ 25\) 度 × \$1,815 ÷ 800 度 = 680\.63 → \$681（尾差 \+1）$/m);
  assert.match(msg, /^合計 \$1,815 ＝ 台電帳單 \$1,815$/m);
});

test('auto-filled (estimated) bill: the bill line shows kWh only, no estimate line', () => {
  const msg = formatLineMessage(computeSplit(input({ billAmount: null, season: 'summer' })));
  assert.match(msg, /^台電帳單：800 度（雙月・夏月）$/m);
  assert.doesNotMatch(msg, HIDDEN);
  assert.match(msg, /^合計 \$2,030 ＝ 台電帳單 \$2,030$/m);
});
