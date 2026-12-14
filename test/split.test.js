import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeSplit, parsePriceCents } from '../src/calc.js';

// Shared fixture: bimonthly non-summer bill, 800 kWh, NT$1815.
// Sub-meters: A 200, B 250, C 275 → Σ 725, public 75 → 25 kWh each.
// Effective kWh: A 225, B 275, C 300 (Σ 800).
const base = () => ({
  months: 2,
  season: 'nonSummer',
  totalKwh: 800,
  billAmount: 1815,
  mode: 'taipower',
  custom: { pricing: 'flat', flat: '5', summer: '', nonSummer: '' },
  rooms: [
    { name: 'A', prev: 1000, curr: 1200 },
    { name: 'B', prev: 500, curr: 750 },
    { name: 'C', prev: 0, curr: 275 },
  ],
});

const amounts = (r) => r.rooms.map((x) => x.amount);

test('public kWh = bill kWh − Σ room kWh, split equally', () => {
  const r = computeSplit(base());
  assert.equal(r.ok, true);
  assert.equal(r.roomKwhSum, 725);
  assert.equal(r.publicKwh, 75);
  assert.deepEqual(r.rooms.map((x) => x.kwh), [200, 250, 275]);
  assert.deepEqual(r.rooms.map((x) => x.publicShare), [25, 25, 25]);
  assert.deepEqual(r.rooms.map((x) => x.effectiveKwh), [225, 275, 300]);
});

test('Taipower mode: rooms pay bill average price and reconcile exactly to the bill', () => {
  // avg = 1815/800 = 2.26875
  // raw: A 225×2.26875=510.46875, B 275×=623.90625, C 300×=680.625 → floors 510+623+680=1813
  // 2 NT$ left → largest remainders B(.906), C(.625) → 510, 624, 681
  const r = computeSplit(base());
  assert.equal(r.reference.total, 1815);
  assert.equal(r.reference.source, 'bill');
  assert.equal(r.cap.value, 2.26875);
  assert.deepEqual(r.rooms.map((x) => x.raw), [510.46875, 623.90625, 680.625]);
  assert.deepEqual(amounts(r), [510, 624, 681]);
  assert.deepEqual(r.rooms.map((x) => x.adjustment), [0, 1, 1]);
  assert.equal(r.collected, 1815);
  assert.equal(r.collectedMinusReference, 0);
  assert.equal(r.progressive.total, 1815);
  assert.equal(r.billDiff, 0); // bill matches progressive estimate
});

test('Taipower mode with fractional public share (70/3) still reconciles', () => {
  const input = base();
  input.rooms[2].curr = 280; // C 280 → Σ 730, public 70
  // raw: 1815×(200+70/3)/800 = 506.6875, 620.125, 688.1875 → 1814 → +1 to A
  const r = computeSplit(input);
  assert.equal(r.publicKwh, 70);
  assert.deepEqual(amounts(r), [507, 620, 688]);
  assert.equal(r.collected, 1815);
});

test('Taipower mode tie on remainders goes to the earlier room', () => {
  const r = computeSplit({
    ...base(),
    totalKwh: 30,
    billAmount: 100,
    rooms: [
      { name: 'A', prev: 0, curr: 10 },
      { name: 'B', prev: 0, curr: 10 },
      { name: 'C', prev: 0, curr: 10 },
    ],
  });
  assert.deepEqual(amounts(r), [34, 33, 33]);
  assert.equal(r.collected, 100);
});

test('Taipower mode without bill amount uses progressive estimate, flagged', () => {
  const r = computeSplit({ ...base(), billAmount: null });
  assert.equal(r.reference.source, 'estimated');
  assert.equal(r.reference.total, 1815);
  assert.equal(r.billDiff, null);
  assert.equal(r.collected, 1815);
});

test('bill differing from progressive estimate is reported', () => {
  const r = computeSplit({ ...base(), billAmount: 1800 });
  assert.equal(r.billDiff, -15); // bill − estimate
  assert.equal(r.collected, 1800);
});

test('single room pays the whole bill', () => {
  const r = computeSplit({ ...base(), totalKwh: 300, billAmount: 700, rooms: [{ name: 'A', prev: 0, curr: 300 }] });
  assert.deepEqual(amounts(r), [700]);
  assert.equal(r.publicKwh, 0);
});

test('custom year-round price under the cap: amounts, totals, no warning', () => {
  // price 2.20 ≤ 2.26875 → A 225×2.2=495, B 605, C 660 → 1760 (55 under bill)
  const r = computeSplit({ ...base(), mode: 'custom', custom: { pricing: 'flat', flat: '2.2' } });
  assert.equal(r.priceCents, 220);
  assert.deepEqual(amounts(r), [495, 605, 660]);
  assert.equal(r.collected, 1760);
  assert.equal(r.collectedMinusReference, -55);
  assert.equal(r.compliance.overcharge, false);
});

test('custom price: rooms add up exactly to total kWh × price (largest remainder)', () => {
  const input = { ...base(), mode: 'custom', custom: { pricing: 'flat', flat: '2.2' } };
  input.rooms = base().rooms;
  input.rooms[2].curr = 280; // public 70 → 23.333 each
  // charge = 800 × 2.2 = 1760. raw A 223.333×2.2=491.33, B 601.33, C 667.33 → floors 1759,
  // 1 left, equal remainders → earlier room A: 492, 601, 667
  const r = computeSplit(input);
  assert.deepEqual(r.charge, { total: 1760, source: 'price' });
  assert.deepEqual(amounts(r), [492, 601, 667]);
  assert.deepEqual(r.rooms.map((x) => x.adjustment), [1, 0, 0]);
  assert.equal(r.collected, 1760);
  assert.equal(r.reference.total, 1815); // the Taipower bill stays the cap reference only
});

test('custom charge total rounds half-up: 333 kWh × 2.25 = 749.25 → $749; × 2.26 = 752.58 → $753', () => {
  const rooms = [{ name: 'A', prev: 0, curr: 111 }, { name: 'B', prev: 0, curr: 111 }, { name: 'C', prev: 0, curr: 111 }];
  const at = (flat) => computeSplit({ ...base(), totalKwh: 333, billAmount: 800, mode: 'custom', custom: { pricing: 'flat', flat }, rooms });
  // 111 × 2.25 = 249.75 each → floors 747, 2 left → A, B: 250, 250, 249
  assert.equal(at('2.25').charge.total, 749);
  assert.deepEqual(amounts(at('2.25')), [250, 250, 249]);
  // 111 × 2.26 = 250.86 each → floors 750, 3 left → all +1
  assert.equal(at('2.26').charge.total, 753);
  assert.deepEqual(amounts(at('2.26')), [251, 251, 251]);
});

test('Taipower mode charge is the bill itself', () => {
  assert.deepEqual(computeSplit(base()).charge, { total: 1815, source: 'bill' });
});

test('custom price above the cap: overcharge warning numbers', () => {
  // price 5 vs cap 2.26875 → excess 2.73125/kWh; collected 225×5+275×5+300×5 = 4000 → 2185 over bill
  const r = computeSplit({ ...base(), mode: 'custom', custom: { pricing: 'flat', flat: '5' } });
  assert.deepEqual(amounts(r), [1125, 1375, 1500]);
  assert.equal(r.collected, 4000);
  assert.equal(r.compliance.overcharge, true);
  assert.equal(r.compliance.excessPerKwh, 2.73125);
  assert.equal(r.collectedMinusReference, 2185);
  assert.equal(r.cap.maxLegalCents, 226); // 2.26875 floored to the cent
});

test('price equal to the cap is allowed; one cent above warns', () => {
  // bill 1800 / 800 kWh = 2.25 exactly
  const at = computeSplit({ ...base(), billAmount: 1800, mode: 'custom', custom: { pricing: 'flat', flat: '2.25' } });
  assert.equal(at.cap.maxLegalCents, 225);
  assert.equal(at.compliance.overcharge, false);
  assert.equal(at.collected, 1800);
  const above = computeSplit({ ...base(), billAmount: 1800, mode: 'custom', custom: { pricing: 'flat', flat: '2.26' } });
  assert.equal(above.compliance.overcharge, true);
  assert.equal(above.compliance.excessPerKwh, 0.01);
  // max legal price (floored) is itself compliant even when the cap has more decimals
  const floored = computeSplit({ ...base(), mode: 'custom', custom: { pricing: 'flat', flat: '2.26' } });
  assert.equal(floored.compliance.overcharge, false);
});

test('custom seasonal prices: season picks the price', () => {
  const custom = { pricing: 'seasonal', summer: '5.5', nonSummer: '4' };
  const summer = computeSplit({ ...base(), season: 'summer', mode: 'custom', custom });
  // charge 800×5.5 = 4400. 225×5.5=1237.5, 275×5.5=1512.5, 300×5.5=1650 → floors 4399, 1 left,
  // tie A/B at .5 → A: 1238, 1512, 1650 (half-up per room would have collected 4401)
  assert.equal(summer.priceCents, 550);
  assert.deepEqual(amounts(summer), [1238, 1512, 1650]);
  assert.equal(summer.collected, 4400);
  const winter = computeSplit({ ...base(), mode: 'custom', custom });
  assert.equal(winter.priceCents, 400);
  assert.deepEqual(amounts(winter), [900, 1100, 1200]);
});

test('custom mode compares against the estimate when no bill amount', () => {
  const r = computeSplit({ ...base(), billAmount: null, mode: 'custom', custom: { pricing: 'flat', flat: '3' } });
  assert.equal(r.reference.source, 'estimated');
  assert.equal(r.compliance.overcharge, true); // 3 > 1815/800
});

test('validation errors', () => {
  const codes = (input) => computeSplit(input).errors.map((e) => e.code);
  assert.deepEqual(codes({ ...base(), rooms: [] }), ['ROOM_COUNT']);
  assert.deepEqual(codes({ ...base(), rooms: Array(25).fill({ name: 'x', prev: 0, curr: 1 }) }), []); // no room cap (Arlo)
  assert.deepEqual(codes({ ...base(), rooms: [{ name: 'A', prev: 10, curr: 5 }] }), ['READING_ORDER']);
  assert.deepEqual(codes({ ...base(), rooms: [{ name: 'A', prev: 1.5, curr: 5 }] }), ['READING_INVALID']);
  assert.deepEqual(codes({ ...base(), totalKwh: 700 }), ['PUBLIC_NEGATIVE']);
  assert.deepEqual(codes({ ...base(), totalKwh: 0 }), ['TOTAL_KWH']);
  assert.deepEqual(codes({ ...base(), billAmount: -1 }), ['BILL_AMOUNT']);
  assert.deepEqual(codes({ ...base(), billAmount: 10.5 }), ['BILL_AMOUNT']);
  assert.deepEqual(codes({ ...base(), mode: 'custom', custom: { pricing: 'flat', flat: '2.255' } }), ['PRICE']);
  assert.deepEqual(codes({ ...base(), mode: 'custom', custom: { pricing: 'flat', flat: '0' } }), ['PRICE']);
  assert.deepEqual(codes({ ...base(), mode: 'custom', custom: { pricing: 'seasonal', summer: '5', nonSummer: '' } }), ['PRICE']);
  assert.equal(computeSplit(base()).errors.length, 0);
});

test('parsePriceCents', () => {
  assert.equal(parsePriceCents('2.26'), 226);
  assert.equal(parsePriceCents('5'), 500);
  assert.equal(parsePriceCents(' 4.5 '), 450);
  assert.equal(parsePriceCents(3.1), 310);
  assert.equal(parsePriceCents('2.255'), null);
  assert.equal(parsePriceCents('abc'), null);
  assert.equal(parsePriceCents(''), null);
});

test('public kWh entered from a public meter is split equally and reconciles (total given and matching)', () => {
  const r = computeSplit({ ...base(), publicKwh: 75 });
  assert.equal(r.publicSource, 'meter');
  assert.equal(r.totalSource, 'bill');
  assert.equal(r.publicKwh, 75);
  assert.deepEqual(amounts(r), [510, 624, 681]);
  assert.equal(r.collected, 1815);
});

test('total kWh is derived as Σ rooms + public when only public kWh is given', () => {
  // Σ 725 + public 75 = 800 → same split as the fixture.
  const r = computeSplit({ ...base(), totalKwh: null, publicKwh: 75 });
  assert.equal(r.ok, true);
  assert.equal(r.totalKwh, 800);
  assert.equal(r.totalSource, 'derived');
  assert.deepEqual(r.rooms.map((x) => x.publicShare), [25, 25, 25]);
  assert.deepEqual(amounts(r), [510, 624, 681]);
  assert.equal(r.collected, 1815);
});

test('public kWh with no bill amount: estimated bill from derived total, rooms still reconcile', () => {
  // public 90 → total 815; non-summer 2 mo: 240×1.78 + 420×2.26 + 155×3.13 = 1861.55 → 1862
  const r = computeSplit({ ...base(), totalKwh: null, billAmount: null, publicKwh: 90 });
  assert.equal(r.totalKwh, 815);
  assert.equal(r.reference.source, 'estimated');
  assert.equal(r.reference.total, 1862);
  assert.deepEqual(r.rooms.map((x) => x.publicShare), [30, 30, 30]);
  assert.equal(r.collected, 1862);
});

test('public kWh in custom mode is charged at the custom price', () => {
  // $5 × (200+25, 250+25, 275+25) = 1125, 1375, 1500
  const r = computeSplit({ ...base(), mode: 'custom', totalKwh: null, publicKwh: 75 });
  assert.deepEqual(amounts(r), [1125, 1375, 1500]);
});

test('public kWh that does not add up with rooms to the bill total is an error', () => {
  const r = computeSplit({ ...base(), publicKwh: 80 });
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors.map((e) => e.code), ['PUBLIC_MISMATCH']);
  assert.match(r.errors[0].message, /各房 725 度 \+ 公共 80 度 = 805 度，與台電帳單總度數 800 度不符/);
});

test('invalid public kWh, and neither total nor public kWh, are errors', () => {
  assert.deepEqual(computeSplit({ ...base(), publicKwh: -1 }).errors.map((e) => e.code), ['PUBLIC_KWH']);
  assert.deepEqual(computeSplit({ ...base(), totalKwh: null }).errors.map((e) => e.code), ['TOTAL_KWH']);
});
