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

const given = (x) => x !== null && x !== undefined;
const roomKwhOf = (rooms) => rooms.map((r) => r.curr - r.prev);
const readingsValid = (rooms) => Array.isArray(rooms) && rooms.length >= 1
  && rooms.every((r) => isNonNegInt(r.prev) && isNonNegInt(r.curr) && r.curr >= r.prev);

/**
 * Bill kWh and public kWh are linked by totalKwh = Σ room kWh + publicKwh: whichever one is given,
 * the other follows. Returns what the form can auto-fill (null when not yet known); never throws.
 * @param input {months, season, totalKwh|null, publicKwh|null, billAmount|null, rooms}
 */
export function autoFill(input) {
  const total = isNonNegInt(input.totalKwh) && input.totalKwh >= 1 ? input.totalKwh : null;
  const pub = isNonNegInt(input.publicKwh) ? input.publicKwh : null;
  const sum = readingsValid(input.rooms) ? roomKwhOf(input.rooms).reduce((s, k) => s + k, 0) : null;
  let totalKwh = total;
  let publicKwh = pub;
  if (sum !== null) {
    if (totalKwh === null && pub !== null && sum + pub >= 1) totalKwh = sum + pub;
    if (publicKwh === null && total !== null && total >= sum) publicKwh = total - sum;
  }
  const billAmount = totalKwh === null ? null
    : progressiveCharge({ kwh: totalKwh, season: input.season, months: input.months }).total;
  const priceCents = input.mode === 'custom' && input.custom ? customPriceCents(input.custom, input.season) : null;
  const chargeAmount = totalKwh === null || !(priceCents > 0) ? null : chargeTotal(totalKwh, priceCents);
  return { totalKwh, publicKwh, billAmount, chargeAmount };
}

/** Custom mode: what the landlord collects in total = total kWh × own price, rounded half-up to NT$1. */
export const chargeTotal = (totalKwh, priceCents) => roundHalfUp(totalKwh * priceCents, 100);

/**
 * Shares num_i / den, floored, with leftover NT$1 units handed to the largest remainders (ties → earlier
 * room), so the amounts add up to exactly `total`. Each share moves by at most +1 from its floor.
 */
function largestRemainder(nums, den, total) {
  const shares = nums.map((num, i) => ({
    i, raw: num / den, rawNum: num, rawDen: den, amount: Math.floor(num / den), rem: num % den, adjustment: 0,
  }));
  let leftover = total - shares.reduce((s, x) => s + x.amount, 0);
  [...shares].sort((a, b) => b.rem - a.rem || a.i - b.i).forEach((x) => {
    if (leftover > 0) { x.amount += 1; x.adjustment = 1; leftover -= 1; }
  });
  return shares.map(({ raw, rawNum, rawDen, amount, adjustment }) => ({ raw, rawNum, rawDen, amount, adjustment }));
}

/** Validates and resolves totalKwh / publicKwh (one may be derived from the other). */
function validate(input) {
  const errors = [];
  const err = (code, message) => errors.push({ code, message });
  const { rooms, billAmount } = input;
  const totalGiven = given(input.totalKwh);
  const publicGiven = given(input.publicKwh);
  let totalKwh = input.totalKwh;
  let publicKwh = null;

  if (totalGiven && !(Number.isInteger(totalKwh) && totalKwh >= 1)) err('TOTAL_KWH', '台電帳單總度數需為正整數');
  if (!totalGiven && !publicGiven) err('TOTAL_KWH', '請填台電帳單總度數（或公共用電度數）');
  if (publicGiven && !isNonNegInt(input.publicKwh)) err('PUBLIC_KWH', '公共用電度數需為 0 以上的整數');
  if (given(billAmount) && !isNonNegInt(billAmount)) err('BILL_AMOUNT', '台電帳單金額需為 0 以上的整數');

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

  if (readingsOk && !errors.length) {
    const sum = roomKwhOf(rooms).reduce((s, k) => s + k, 0);
    if (publicGiven) {
      publicKwh = input.publicKwh;
      if (!totalGiven) {
        totalKwh = sum + publicKwh;
        if (totalKwh < 1) err('TOTAL_KWH', '各房與公共用電合計需至少 1 度');
      } else if (sum + publicKwh !== totalKwh) {
        err('PUBLIC_MISMATCH', `各房 ${sum} 度 + 公共 ${publicKwh} 度 = ${sum + publicKwh} 度，與台電帳單總度數 ${totalKwh} 度不符；請檢查讀數，或清空公共用電讓它自動計算`);
      }
    } else if (sum > totalKwh) {
      err('PUBLIC_NEGATIVE', `各房度數合計 ${sum} 度，超過台電帳單總度數 ${totalKwh} 度，請檢查讀數`);
    } else {
      publicKwh = totalKwh - sum;
    }
  }

  if (input.mode === 'custom') {
    const c = input.custom ?? {};
    const prices = c.pricing === 'seasonal' ? [c.summer, c.nonSummer] : [c.flat];
    if (prices.some((p) => !(parsePriceCents(p) > 0))) err('PRICE', '自訂每度價格需大於 0，最多到小數第 2 位');
  }
  return { errors, totalKwh, publicKwh, publicSource: publicGiven ? 'meter' : 'derived', totalSource: totalGiven ? 'bill' : 'derived' };
}

function customPriceCents(custom, season) {
  if (custom.pricing === 'seasonal') return parsePriceCents(season === 'summer' ? custom.summer : custom.nonSummer);
  return parsePriceCents(custom.flat);
}

/**
 * @param input {months, season, totalKwh|null, publicKwh|null, billAmount|null, mode:'taipower'|'custom',
 *               custom:{pricing:'flat'|'seasonal', flat, summer, nonSummer}, rooms:[{name, prev, curr}]}
 *   publicKwh null → totalKwh − Σ room kWh; totalKwh null → Σ room kWh + publicKwh; both → must agree.
 */
export function computeSplit(input) {
  const { errors, totalKwh, publicKwh, publicSource, totalSource } = validate(input);
  if (errors.length) return { ok: false, errors };

  const { months, season, mode } = input;
  const billAmount = input.billAmount ?? null;
  const n = input.rooms.length;

  const progressive = progressiveCharge({ kwh: totalKwh, season, months });
  const reference = billAmount === null
    ? { total: progressive.total, source: 'estimated' }
    : { total: billAmount, source: 'bill' };

  const roomKwh = roomKwhOf(input.rooms);
  const roomKwhSum = roomKwh.reduce((s, k) => s + k, 0);
  // Weight = effective kWh × n, an integer: own×n + publicKwh. Σ weights = totalKwh × n.
  const weights = roomKwh.map((k) => k * n + publicKwh);
  const weightSum = totalKwh * n;

  // Taipower: split the bill at its average price. Custom: split total kWh × own price; the Taipower
  // bill (reference) is then only the legal-cap check. Either way rooms add up exactly to `charge`.
  const priceCents = mode === 'custom' ? customPriceCents(input.custom, season) : null;
  const charge = mode === 'custom'
    ? { total: chargeTotal(totalKwh, priceCents), source: 'price' }
    : { ...reference };
  let rooms = mode === 'custom'
    ? largestRemainder(weights.map((w) => w * priceCents), n * 100, charge.total)
    : largestRemainder(weights.map((w) => reference.total * w), weightSum, charge.total);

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
    totalSource,
    roomKwhSum,
    publicKwh,
    publicSource,
    progressive,
    reference,
    charge,
    billDiff: billAmount === null ? null : billAmount - progressive.total,
    cap,
    priceCents,
    customPricing: mode === 'custom' ? (input.custom.pricing === 'seasonal' ? 'seasonal' : 'flat') : null,
    roomCount: n,
    rooms,
    collected,
    collectedMinusReference: collected - reference.total,
    compliance,
  };
}
