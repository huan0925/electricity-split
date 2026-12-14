import { test } from 'node:test';
import assert from 'node:assert/strict';
import { progressiveCharge } from '../src/calc.js';
import { RATES } from '../src/rates.js';

test('rates table matches Taipower residential non-TOU rates verified 2026-12-13', () => {
  assert.deepEqual(RATES.tierUpperKwh, [120, 330, 500, 700, 1000, null]);
  assert.deepEqual(RATES.nonSummerCents, [178, 226, 313, 424, 527, 703]);
  assert.deepEqual(RATES.summerCents, [178, 255, 380, 514, 644, 886]);
  assert.equal(RATES.verifiedOn, '2026-12-13');
});

test('non-summer bimonthly 800 kWh: tiers doubled', () => {
  // 240×1.78=427.20 + 420×2.26=949.20 + 140×3.13=438.20 = 1814.60 → 1815
  const r = progressiveCharge({ kwh: 800, season: 'nonSummer', months: 2 });
  assert.deepEqual(
    r.rows.map((x) => [x.from, x.to, x.kwh, x.rateCents, x.amountCents]),
    [
      [1, 240, 240, 178, 42720],
      [241, 660, 420, 226, 94920],
      [661, 1000, 140, 313, 43820],
    ],
  );
  assert.equal(r.totalCents, 181460);
  assert.equal(r.total, 1815);
});

test('summer bimonthly 800 kWh', () => {
  // 427.20 + 420×2.55=1071.00 + 140×3.80=532.00 = 2030.20 → 2030
  const r = progressiveCharge({ kwh: 800, season: 'summer', months: 2 });
  assert.equal(r.totalCents, 203020);
  assert.equal(r.total, 2030);
});

test('summer monthly 1200 kWh hits all six tiers', () => {
  // 120×1.78=213.6, 210×2.55=535.5, 170×3.80=646, 200×5.14=1028, 300×6.44=1932, 200×8.86=1772
  const r = progressiveCharge({ kwh: 1200, season: 'summer', months: 1 });
  assert.equal(r.rows.length, 6);
  assert.deepEqual(r.rows.map((x) => x.amountCents), [21360, 53550, 64600, 102800, 193200, 177200]);
  assert.equal(r.rows[5].to, null); // open-ended top tier
  assert.equal(r.totalCents, 612710);
  assert.equal(r.total, 6127);
});

test('non-summer monthly 1200 kWh', () => {
  // 213.6 + 210×2.26=474.6 + 170×3.13=532.1 + 200×4.24=848 + 300×5.27=1581 + 200×7.03=1406 = 5055.3
  const r = progressiveCharge({ kwh: 1200, season: 'nonSummer', months: 1 });
  assert.equal(r.totalCents, 505530);
  assert.equal(r.total, 5055);
});

test('exact tier boundary and half-up rounding', () => {
  // 120×1.78 = 213.60 → 214 (half-up on .60)
  const r = progressiveCharge({ kwh: 120, season: 'summer', months: 1 });
  assert.equal(r.rows.length, 1);
  assert.equal(r.total, 214);
  // 125 kWh monthly non-summer: 213.60 + 5×2.26=11.30 → 224.90 → 225
  assert.equal(progressiveCharge({ kwh: 125, season: 'nonSummer', months: 1 }).total, 225);
  // 25×1.78 = 44.50 → 45 (exact .50 rounds up)
  assert.equal(progressiveCharge({ kwh: 25, season: 'summer', months: 1 }).total, 45);
  assert.equal(progressiveCharge({ kwh: 0, season: 'summer', months: 2 }).total, 0);
});
