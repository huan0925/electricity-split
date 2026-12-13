// Pure calculation engine. All money math is integer (cents or whole NT$) so totals are exact.
import { RATES } from './rates.js';

export const MAX_ROOMS = 10;
export const defaultRoomName = (i) => `房間${i + 1}`;

const isNonNegInt = (x) => Number.isInteger(x) && x >= 0;
export const roundHalfUp = (num, den) => Math.floor((2 * num + den) / (2 * den));

export function progressiveCharge({ kwh, season, months }) {
  const rates = season === 'summer' ? RATES.summerCents : RATES.nonSummerCents;
  const rows = [];
  let lower = 0;
  for (let i = 0; i < rates.length && lower < kwh; i++) {
    const upper = RATES.tierUpperKwh[i] === null ? null : RATES.tierUpperKwh[i] * months;
    const inTier = (upper === null ? kwh : Math.min(kwh, upper)) - lower;
    rows.push({ from: lower + 1, to: upper, kwh: inTier, rateCents: rates[i], amountCents: inTier * rates[i] });
    if (upper === null) break;
    lower = upper;
  }
  const totalCents = rows.reduce((s, r) => s + r.amountCents, 0);
  return { rows, totalCents, total: roundHalfUp(totalCents, 100) };
}

/** '2.26' | 2.26 → 226; anything else (or more than 2 decimals) → null. */
export function parsePriceCents(value) {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? '').trim());
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

function validate(input) {
  const errors = [];
  const err = (code, message) => errors.push({ code, message });
  const { rooms, totalKwh, billAmount } = input;

  if (!Number.isInteger(totalKwh) || totalKwh < 1) err('TOTAL_KWH', '台電帳單總度數需為正整數');
  if (billAmount !== null && billAmount !== undefined && !isNonNegInt(billAmount)) {
    err('BILL_AMOUNT', '台電帳單金額需為 0 以上的整數');
  }

  let readingsOk = true;
  if (!Array.isArray(rooms) || rooms.length < 1 || rooms.length > MAX_ROOMS) {
    err('ROOM_COUNT', `房間數需為 1–${MAX_ROOMS} 間`);
    readingsOk = false;
  } else {
    rooms.forEach((r, i) => {
      const label = r.name || defaultRoomName(i);
      if (!isNonNegInt(r.prev) || !isNonNegInt(r.curr)) {
        err('READING_INVALID', `${label}：電表讀數需為 0 以上的整數`);
        readingsOk = false;
      } else if (r.curr < r.prev) {
        err('READING_ORDER', `${label}：本期讀數不可小於上期讀數`);
        readingsOk = false;
      }
    });
  }

  if (readingsOk && Number.isInteger(totalKwh) && totalKwh >= 1) {
    const sum = rooms.reduce((s, r) => s + (r.curr - r.prev), 0);
    if (sum > totalKwh) err('PUBLIC_NEGATIVE', `各房度數合計 ${sum} 度，超過台電帳單總度數 ${totalKwh} 度，請檢查讀數`);
  }

  if (input.mode === 'custom') {
    const c = input.custom ?? {};
    const prices = c.pricing === 'seasonal' ? [c.summer, c.nonSummer] : [c.flat];
    if (prices.some((p) => !(parsePriceCents(p) > 0))) err('PRICE', '自訂每度價格需大於 0，最多到小數第 2 位');
  }
  return errors;
}

function customPriceCents(custom, season) {
  if (custom.pricing === 'seasonal') return parsePriceCents(season === 'summer' ? custom.summer : custom.nonSummer);
  return parsePriceCents(custom.flat);
}

/**
 * @param input {months, season, totalKwh, billAmount|null, mode:'taipower'|'custom',
 *               custom:{pricing:'flat'|'seasonal', flat, summer, nonSummer}, rooms:[{name, prev, curr}]}
 */
export function computeSplit(input) {
  const errors = validate(input);
  if (errors.length) return { ok: false, errors };

  const { months, season, totalKwh, mode } = input;
  const billAmount = input.billAmount ?? null;
  const n = input.rooms.length;

  const progressive = progressiveCharge({ kwh: totalKwh, season, months });
  const reference = billAmount === null
    ? { total: progressive.total, source: 'estimated' }
    : { total: billAmount, source: 'bill' };

  const roomKwh = input.rooms.map((r) => r.curr - r.prev);
  const roomKwhSum = roomKwh.reduce((s, k) => s + k, 0);
  const publicKwh = totalKwh - roomKwhSum;
  // Weight = effective kWh × n, an integer: own×n + publicKwh. Σ weights = totalKwh × n.
  const weights = roomKwh.map((k) => k * n + publicKwh);
  const weightSum = totalKwh * n;

  let rooms;
  let priceCents = null;
  if (mode === 'custom') {
    priceCents = customPriceCents(input.custom, season);
    rooms = weights.map((w) => {
      const num = w * priceCents;
      const den = n * 100;
      return { raw: num / den, rawNum: num, rawDen: den, amount: roundHalfUp(num, den), adjustment: 0 };
    });
  } else {
    // Largest remainder: floor each share, hand leftover NT$1 units to the biggest remainders.
    const shares = weights.map((w, i) => {
      const num = reference.total * w;
      return {
        i, raw: num / weightSum, rawNum: num, rawDen: weightSum,
        amount: Math.floor(num / weightSum), rem: num % weightSum, adjustment: 0,
      };
    });
    let leftover = reference.total - shares.reduce((s, x) => s + x.amount, 0);
    [...shares].sort((a, b) => b.rem - a.rem || a.i - b.i).forEach((x) => {
      if (leftover > 0) { x.amount += 1; x.adjustment = 1; leftover -= 1; }
    });
    rooms = shares.map(({ raw, rawNum, rawDen, amount, adjustment }) => ({ raw, rawNum, rawDen, amount, adjustment }));
  }

  rooms = rooms.map((r, i) => ({
    name: input.rooms[i].name || defaultRoomName(i),
    prev: input.rooms[i].prev,
    curr: input.rooms[i].curr,
    kwh: roomKwh[i],
    publicShare: publicKwh / n,
    effectiveKwh: weights[i] / n,
    ...r,
  }));

  const collected = rooms.reduce((s, r) => s + r.amount, 0);
  const cap = {
    value: reference.total / totalKwh,
    num: reference.total,
    den: totalKwh,
    maxLegalCents: Math.floor((reference.total * 100) / totalKwh),
  };
  let compliance = null;
  if (mode === 'custom') {
    const excessNum = priceCents * totalKwh - reference.total * 100; // > 0 ⇔ price > cap, exact
    compliance = {
      overcharge: excessNum > 0,
      excessPerKwh: excessNum > 0 ? excessNum / (100 * totalKwh) : 0,
      excessNum: Math.max(excessNum, 0),
      excessDen: 100 * totalKwh,
    };
  }

  return {
    ok: true,
    errors: [],
    mode,
    season,
    months,
    totalKwh,
    roomKwhSum,
    publicKwh,
    progressive,
    reference,
    billDiff: billAmount === null ? null : billAmount - progressive.total,
    cap,
    priceCents,
    customPricing: mode === 'custom' ? (input.custom.pricing === 'seasonal' ? 'seasonal' : 'flat') : null,
    rooms,
    collected,
    collectedMinusReference: collected - reference.total,
    compliance,
  };
}
