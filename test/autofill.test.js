import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoFill } from '../src/calc.js';

// Rooms A 200, B 250, C 275 kWh → Σ 725.
const rooms = [{ prev: 1000, curr: 1200 }, { prev: 500, curr: 750 }, { prev: 0, curr: 275 }];
const fill = (over) => autoFill({ months: 2, season: 'nonSummer', totalKwh: null, publicKwh: null, billAmount: null, rooms, ...over });

test('bill amount auto-fills from the progressive rates for season × billing months', () => {
  // 800 kWh, hand-computed:
  // non-summer 2 mo: 240×1.78 + 420×2.26 + 140×3.13 = 1814.60 → 1815
  // summer 2 mo:     240×1.78 + 420×2.55 + 140×3.80 = 2030.20 → 2030
  // non-summer 1 mo: 120×1.78 + 210×2.26 + 170×3.13 + 200×4.24 + 100×5.27 = 2595.30 → 2595
  // summer 1 mo:     120×1.78 + 210×2.55 + 170×3.80 + 200×5.14 + 100×6.44 = 3067.10 → 3067
  assert.equal(fill({ totalKwh: 800 }).billAmount, 1815);
  assert.equal(fill({ totalKwh: 800, season: 'summer' }).billAmount, 2030);
  assert.equal(fill({ totalKwh: 800, months: 1 }).billAmount, 2595);
  assert.equal(fill({ totalKwh: 800, months: 1, season: 'summer' }).billAmount, 3067);
});

test('bill amount auto-fills from total kWh alone, before any room reading', () => {
  assert.deepEqual(fill({ totalKwh: 800, rooms: [{ prev: NaN, curr: NaN }] }), { totalKwh: 800, publicKwh: null, billAmount: 1815 });
});

test('public kWh auto-fills as total − Σ rooms', () => {
  assert.deepEqual(fill({ totalKwh: 800 }), { totalKwh: 800, publicKwh: 75, billAmount: 1815 });
});

test('total kWh (and so the bill) auto-fills as Σ rooms + public when only public kWh is entered', () => {
  assert.deepEqual(fill({ publicKwh: 75 }), { totalKwh: 800, publicKwh: 75, billAmount: 1815 });
});

test('nothing is guessed when it cannot be known', () => {
  assert.deepEqual(fill({}), { totalKwh: null, publicKwh: null, billAmount: null });
  assert.equal(fill({ totalKwh: 700 }).publicKwh, null); // rooms exceed total: no negative public
  assert.equal(fill({ totalKwh: 0 }).billAmount, null);
});
