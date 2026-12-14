// Tenant-first overcharge checker (roadmap 7): is the landlord's per-kWh price over the legal cap
// (the bill's 當期每度平均電價), and by how much this period? Pure, no DOM; reuses calc.js maths.
import { progressiveCharge, parsePriceCents, roundHalfUp } from './calc.js';
import { RATES } from './rates.js';
import { fmtInt, fmtMoney, fmtCents, fmtRatio, DISCLAIMER } from './message.js';
import { normalise, toInt } from './form.js';

const SEASON_SHORT = { summer: '夏月', nonSummer: '非夏月' };
const LEASES = ['after', 'before', 'unsure'];
/** Building totals per month used for the "no bill yet" range: a 2–5 room shared house. */
const TYPICAL_MONTHLY_KWH = [300, 1000];

const blank = (v) => normalise(v).replace(/[，,]/g, '') === '';

/** Form strings → checker input. Blank optional fields are null; junk is NaN so validation flags it. */
export function toCheckInput(raw) {
  return {
    price: normalise(raw.price),
    usageKwh: toInt(raw.usage),
    totalKwh: blank(raw.totalKwh) ? null : toInt(raw.totalKwh),
    billAmount: blank(raw.billAmount) ? null : toInt(raw.billAmount),
    months: raw.months === '1' ? 1 : 2,
    season: raw.season === 'summer' ? 'summer' : 'nonSummer',
    lease: LEASES.includes(raw.lease) ? raw.lease : 'unsure',
  };
}

const avgCentsAt = (kwh, season, months) => progressiveCharge({ kwh, season, months }).totalCents / kwh;

/**
 * @returns {ok:false, errors:[{code,message}]} or {ok:true, verdict, ...numbers}.
 *   verdict 'legal' | 'over' — measured against the bill (or its progressive estimate when only kWh is given);
 *   'likelyLegal' | 'likelyOver' | 'needBill' — no building kWh yet, judged against the typical range.
 */
export function checkPrice(input) {
  const errors = [];
  const err = (code, message) => errors.push({ code, message });
  const priceCents = parsePriceCents(input.price);
  if (!(priceCents > 0)) err('PRICE', '房東每度收費需大於 0，最多到小數第 2 位');
  if (!(Number.isInteger(input.usageKwh) && input.usageKwh >= 1)) err('USAGE', '你這期的用電度數需為正整數');
  const hasTotal = input.totalKwh !== null;
  if (hasTotal && !(Number.isInteger(input.totalKwh) && input.totalKwh >= 1)) err('TOTAL_KWH', '台電帳單總度數需為正整數');
  if (input.billAmount !== null && !(Number.isInteger(input.billAmount) && input.billAmount >= 0)) err('BILL_AMOUNT', '台電帳單金額需為 0 以上的整數');
  if (input.billAmount !== null && !hasTotal) err('TOTAL_KWH', '有帳單金額時，也請填帳單總度數，才算得出每度平均電價');
  if (!errors.length && hasTotal && input.totalKwh < input.usageKwh) err('TOTAL_KWH', `帳單總度數 ${fmtInt(input.totalKwh)} 度比你自己的 ${fmtInt(input.usageKwh)} 度還少，請檢查`);
  if (errors.length) return { ok: false, errors };

  const { usageKwh: u, months, season, lease } = input;
  const charged = roundHalfUp(u * priceCents, 100);
  const base = { ok: true, errors: [], priceCents, usageKwh: u, months, season, lease, charged };

  if (!hasTotal) {
    const [lo, hi] = TYPICAL_MONTHLY_KWH.map((k) => k * months);
    const rangeCents = [avgCentsAt(lo, season, months), avgCentsAt(hi, season, months)];
    const verdict = priceCents <= rangeCents[0] ? 'likelyLegal' : priceCents > rangeCents[1] ? 'likelyOver' : 'needBill';
    return { ...base, verdict, range: { loKwh: lo, hiKwh: hi, loCents: rangeCents[0], hiCents: rangeCents[1] } };
  }

  const tk = input.totalKwh;
  const estimated = input.billAmount === null;
  const tb = estimated ? progressiveCharge({ kwh: tk, season, months }).total : input.billAmount;
  const excessNum = priceCents * tk - tb * 100; // > 0 ⇔ price > cap, exact integers
  const fair = roundHalfUp(u * tb, tk); // your kWh × the bill's average price
  return {
    ...base,
    verdict: excessNum > 0 ? 'over' : 'legal',
    totalKwh: tk,
    reference: { total: tb, source: estimated ? 'estimated' : 'bill' },
    cap: { num: tb, den: tk, maxLegalCents: Math.floor((tb * 100) / tk) },
    excessNum: Math.max(excessNum, 0),
    excessDen: 100 * tk,
    fair,
    overpaid: Math.max(charged - fair, 0),
  };
}

const avgText = (r) => fmtRatio(r.cap.num, r.cap.den, 4);
const centsText = (c) => fmtRatio(Math.round(c * 100), 10000, 2);

/** One headline per verdict, worded to inform rather than accuse. */
export function verdictText(r) {
  switch (r.verdict) {
    case 'over': return `每度 ${fmtCents(r.priceCents)} 元，超過這期合法上限 ${fmtCents(r.cap.maxLegalCents)} 元`;
    case 'legal': return `每度 ${fmtCents(r.priceCents)} 元，沒有超過這期合法上限 ${fmtCents(r.cap.maxLegalCents)} 元`;
    case 'likelyOver': return `每度 ${fmtCents(r.priceCents)} 元，很可能超過上限，要看帳單才能確定`;
    case 'likelyLegal': return `每度 ${fmtCents(r.priceCents)} 元，很可能沒有超過上限`;
    default: return `每度 ${fmtCents(r.priceCents)} 元，要看台電帳單才知道`;
  }
}

/** The lease-date caveat: the cap binds leases signed on or after 113-07-15 and is not retroactive. */
export function leaseText(lease) {
  if (lease === 'after') return '你的租約是 113年7月15日 起簽的，適用這個上限。';
  if (lease === 'before') return '你的租約是 113年7月15日 前簽的，新規定不溯及既往，這個上限不直接適用，但可以當作和房東討論的參考。';
  return '這個上限適用於 113年7月15日 起簽訂的租約；之前簽的不溯及既往。請看一下租約的簽約日。';
}

/** Lines for the receipt (what was checked and how). */
export function detailLines(r) {
  const lines = [`房東每度收費：${fmtCents(r.priceCents)} 元`, `你這期用電：${fmtInt(r.usageKwh)} 度 × ${fmtCents(r.priceCents)} 元 = ${fmtMoney(r.charged)}`];
  if (r.reference) {
    const season = `${r.months === 1 ? '單月' : '雙月'}・${SEASON_SHORT[r.season]}`;
    lines.push(r.reference.source === 'bill'
      ? `台電帳單：${fmtInt(r.totalKwh)} 度／${fmtMoney(r.reference.total)}`
      : `台電帳單：${fmtInt(r.totalKwh)} 度／約 ${fmtMoney(r.reference.total)}（依累進費率估算，${season}）`);
    lines.push(`當期每度平均電價：${fmtMoney(r.reference.total)} ÷ ${fmtInt(r.totalKwh)} 度 = ${avgText(r)} 元（合法上限，取到分 ${fmtCents(r.cap.maxLegalCents)} 元）`);
    if (r.verdict === 'over') {
      lines.push(`每度多收：${fmtRatio(r.excessNum, r.excessDen, 4)} 元`);
      lines.push(`照平均電價算：${fmtInt(r.usageKwh)} 度 × ${avgText(r)} 元 ≈ ${fmtMoney(r.fair)}，這期約多付 ${fmtMoney(r.overpaid)}`);
    }
  } else {
    const { range } = r;
    lines.push(`還沒填帳單：一般分租${r.months === 1 ? '單月' : '雙月'}總用電 ${fmtInt(range.loKwh)}–${fmtInt(range.hiKwh)} 度，`
      + `台電${SEASON_SHORT[r.season]}每度平均約 ${centsText(range.loCents)}–${centsText(range.hiCents)} 元`);
  }
  return lines;
}

/**
 * The polite message a tenant sends the landlord. Asks, never accuses; offers the free splitter so the
 * landlord can switch to the bill's average price. `checkLink` is this check, `toolLink` the landlord tool.
 */
export function landlordMessage(r, { checkLink = '', toolLink = '' } = {}) {
  const out = ['房東您好，想跟您確認一下這期電費的算法。'];
  if (!r.reference) {
    out.push(`目前每度收 ${fmtCents(r.priceCents)} 元，我這期用了 ${fmtInt(r.usageKwh)} 度。`);
    out.push('想請問這期台電帳單的總度數和金額，方便拍給我看一下嗎？我想核對每度平均電價，謝謝您！');
  } else if (r.verdict === 'legal') {
    out.push(`我核對了一下：每度 ${fmtCents(r.priceCents)} 元，沒有超過台電帳單的當期每度平均電價 ${avgText(r)} 元，謝謝您！`);
  } else {
    const bill = r.reference.source === 'bill'
      ? `台電帳單這期是 ${fmtInt(r.totalKwh)} 度／${fmtMoney(r.reference.total)}`
      : `這期總用電 ${fmtInt(r.totalKwh)} 度，依台電累進費率估算帳單約 ${fmtMoney(r.reference.total)}`;
    out.push(`目前每度收 ${fmtCents(r.priceCents)} 元；${bill}，每度平均約 ${avgText(r)} 元。`);
    if (r.lease === 'before') {
      out.push('我們的租約是 113年7月15日 前簽的，新規定不溯及既往；不過想跟您商量，是否方便改成依台電帳單的平均電價計算？');
    } else {
      out.push('依內政部「住宅租賃定型化契約應記載及不得記載事項」，113年7月15日起簽訂的租約，每度電費不超過電費單的當期每度平均電價，'
        + `這期最多約每度 ${fmtCents(r.cap.maxLegalCents)} 元。`);
      out.push(`我這期用 ${fmtInt(r.usageKwh)} 度，照平均電價約 ${fmtMoney(r.fair)}，目前是 ${fmtMoney(r.charged)}。想請您看看是否方便依帳單平均電價計算？`);
    }
    if (r.reference.source === 'estimated') out.push('上面帳單金額是我估算的，方便的話也想看一下實際帳單。');
    out.push('如果是我算錯了，也請跟我說，謝謝您！');
  }
  if (toolLink) out.push(`有一個免費工具可以直接照台電帳單分攤各房電費：${toolLink}`);
  if (checkLink) out.push(`我的核對明細：${checkLink}`);
  return out.join('\n');
}

/** Short text a tenant shares with friends or a group: the result plus the link to check their own. */
export function shareText(r, link) {
  return [`電費每度收多少才合法？我查了：${verdictText(r)}。`, `30 秒自己查：${link}`, `※ ${DISCLAIMER}`].join('\n');
}

// ── Shareable link: the check's inputs in the URL fragment (never sent to a server) ─────────────────
const KEYS = { price: 'p', usage: 'u', totalKwh: 'tk', billAmount: 'tb', months: 'mo', season: 'se', lease: 'l' };

export function encodeCheck(raw) {
  const params = new URLSearchParams({ c: '1' });
  for (const [k, short] of Object.entries(KEYS)) {
    const v = normalise(raw[k]).replace(/[，,]/g, '');
    if (v) params.set(short, k === 'season' ? (v === 'summer' ? 's' : 'n') : k === 'lease' ? v[0] : v);
  }
  return params.toString();
}

export const isCheckHash = (hash) => /^#?c=1(&|$)/.test(String(hash ?? ''));

/** Fragment → form strings (only well-formed values; the page recomputes everything from them). */
export function decodeCheck(hash) {
  const params = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
  if (params.get('c') !== '1') return null;
  const num = (k, re = /^\d{1,7}$/) => (re.test(params.get(k) ?? '') ? params.get(k) : '');
  return {
    price: num('p', /^\d{1,3}(\.\d{1,2})?$/),
    usage: num('u'),
    totalKwh: num('tk'),
    billAmount: num('tb'),
    months: params.get('mo') === '1' ? '1' : '2',
    season: params.get('se') === 's' ? 'summer' : 'nonSummer',
    lease: { a: 'after', b: 'before' }[params.get('l')] ?? 'unsure',
  };
}

export const RATE_SOURCE = `費率依據：${RATES.name}（查核日 ${RATES.verifiedOn}）`;
