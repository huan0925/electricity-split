// Tenant checker (roadmap 7, Arlo 2026-12-14 reposition): did the landlord charge the right amount?
// The tenant enters what was charged, their own kWh (+ optional public share) and how the landlord prices
// electricity (a fixed per-kWh price, or the Taipower bill's average). We recompute the expected amount and
// show the difference. The legal cap (當期每度平均電價) is secondary reference only. Pure, no DOM.
import { progressiveCharge, parsePriceCents, roundHalfUp } from './calc.js';
import { RATES } from './rates.js';
import { fmtInt, fmtMoney, fmtCents, fmtRatio, DISCLAIMER } from './message.js';
import { normalise, toInt } from './form.js';

const SEASON_SHORT = { summer: '夏月', nonSummer: '非夏月' };
/** Building totals per month used for the "no bill" reference range: a 2–5 room shared house. */
const TYPICAL_MONTHLY_KWH = [300, 1000];
/** Per-room rounding (and the landlord tool's "rooms add up to the bill" step) can move a room by NT$1. */
export const ROUNDING_TOLERANCE = 1;

const blank = (v) => normalise(v).replace(/[，,]/g, '') === '';
/** Public share may be fractional (公電 ÷ 房數): up to 2 decimals, held as hundredths of a kWh. */
const toKwh100 = (v) => parsePriceCents(normalise(v).replace(/[，,]/g, ''));
const kwhText = (k100) => fmtRatio(k100, 100, 2);

/** Form strings → checker input. Blank optional fields are null; junk is NaN so validation flags it. */
export function toCheckInput(raw) {
  return {
    charged: toInt(raw.charged),
    usageKwh: toInt(raw.usage),
    publicKwh100: blank(raw.publicKwh) ? null : (toKwh100(raw.publicKwh) ?? NaN),
    mode: raw.mode === 'taipower' ? 'taipower' : 'price',
    price: normalise(raw.price),
    totalKwh: blank(raw.totalKwh) ? null : toInt(raw.totalKwh),
    billAmount: blank(raw.billAmount) ? null : toInt(raw.billAmount),
    months: raw.months === '1' ? 1 : 2,
    season: raw.season === 'summer' ? 'summer' : 'nonSummer',
  };
}

const avgCentsAt = (kwh, season, months) => progressiveCharge({ kwh, season, months }).totalCents / kwh;

/**
 * @returns {ok:false, errors:[{code,message}]} or {ok:true, verdict:'match'|'over'|'under', expected, diff, ...}.
 *   diff = charged − expected (NT$); |diff| ≤ ROUNDING_TOLERANCE counts as a match.
 *   `legal` is the secondary reference: the price compared with the bill's average (or a typical range).
 */
export function checkAmount(input) {
  const errors = [];
  const err = (code, message) => errors.push({ code, message });
  const { mode, months, season } = input;
  if (!(Number.isInteger(input.charged) && input.charged >= 0)) err('CHARGED', '房東這期收你的金額需為 0 以上的整數（元）');
  if (!(Number.isInteger(input.usageKwh) && input.usageKwh >= 0)) err('USAGE', '你這期的用電度數需為 0 以上的整數');
  const pub = input.publicKwh100;
  if (pub !== null && !(Number.isInteger(pub) && pub >= 0)) err('PUBLIC', '公電分攤度數需為 0 以上的數字，最多到小數第 2 位');
  const priceCents = mode === 'price' ? parsePriceCents(input.price) : null;
  if (mode === 'price' && !(priceCents > 0)) err('PRICE', '房東每度收費需大於 0，最多到小數第 2 位');
  const hasTotal = input.totalKwh !== null;
  if (hasTotal && !(Number.isInteger(input.totalKwh) && input.totalKwh >= 1)) err('TOTAL_KWH', '台電帳單總度數需為正整數');
  if (!hasTotal && mode === 'taipower') err('TOTAL_KWH', '照台電帳單平均算，需要帳單總度數');
  if (input.billAmount !== null && !(Number.isInteger(input.billAmount) && input.billAmount >= 0)) err('BILL_AMOUNT', '台電帳單金額需為 0 以上的整數');
  if (input.billAmount !== null && !hasTotal && mode === 'price') err('TOTAL_KWH', '有帳單金額時，也請填帳單總度數，才算得出每度平均電價');
  if (errors.length) return { ok: false, errors };

  const kwh100 = input.usageKwh * 100 + (pub ?? 0);
  if (kwh100 < 1) return { ok: false, errors: [{ code: 'USAGE', message: '計費度數是 0，請填你這期的用電度數' }] };
  if (hasTotal && input.totalKwh * 100 < kwh100) {
    return { ok: false, errors: [{ code: 'TOTAL_KWH', message: `帳單總度數 ${fmtInt(input.totalKwh)} 度比你的計費度數 ${kwhText(kwh100)} 度還少，請檢查` }] };
  }

  const tk = input.totalKwh;
  const reference = hasTotal
    ? { total: input.billAmount ?? progressiveCharge({ kwh: tk, season, months }).total, source: input.billAmount === null ? 'estimated' : 'bill' }
    : null;
  const expected = mode === 'price'
    ? roundHalfUp(kwh100 * priceCents, 10000)
    : roundHalfUp(kwh100 * reference.total, 100 * tk);
  const diff = input.charged - expected;
  const verdict = Math.abs(diff) <= ROUNDING_TOLERANCE ? 'match' : diff > 0 ? 'over' : 'under';

  let legal;
  if (reference) {
    const avg = { num: reference.total, den: tk };
    // In Taipower mode the price *is* the average, so it sits exactly on the cap.
    const overCap = mode === 'price' && priceCents * tk > reference.total * 100;
    legal = { kind: 'bill', avg, overCap, maxLegalCents: Math.floor((reference.total * 100) / tk) };
  } else {
    const [lo, hi] = TYPICAL_MONTHLY_KWH.map((k) => k * months);
    legal = { kind: 'range', loKwh: lo, hiKwh: hi, loCents: avgCentsAt(lo, season, months), hiCents: avgCentsAt(hi, season, months) };
  }

  return {
    ok: true, errors: [], verdict, mode, months, season,
    charged: input.charged, usageKwh: input.usageKwh, publicKwh100: pub, kwh100,
    priceCents, totalKwh: tk, reference, expected, diff, legal,
  };
}

const avgText = (avg) => fmtRatio(avg.num, avg.den, 4);
const centsText = (c) => fmtRatio(Math.round(c * 100), 10000, 2);

/** "250 度" or "250 + 12.5 = 262.5 度". */
export const billedKwhText = (r) => (r.publicKwh100
  ? `${fmtInt(r.usageKwh)} + ${kwhText(r.publicKwh100)} = ${kwhText(r.kwh100)} 度`
  : `${kwhText(r.kwh100)} 度`);

/** "262.5 度 × 5 元 = $1,313" — how the expected amount follows from the landlord's own pricing. */
export function formulaText(r) {
  const unit = r.mode === 'price' ? `${fmtCents(r.priceCents)} 元` : `${avgText(r.legal.avg)} 元（台電平均）`;
  return `${kwhText(r.kwh100)} 度 × ${unit} = ${fmtMoney(r.expected)}`;
}

/** The headline. Factual about the difference, never about intent. */
export function verdictText(r) {
  if (r.verdict === 'match') {
    return r.diff === 0
      ? `相符：房東收 ${fmtMoney(r.charged)}，和算出來的一樣`
      : `相符：房東收 ${fmtMoney(r.charged)}，算出來 ${fmtMoney(r.expected)}，差 $1 是四捨五入`;
  }
  const word = r.verdict === 'over' ? '多' : '少';
  return `不相符：房東收 ${fmtMoney(r.charged)}，算出來應為 ${fmtMoney(r.expected)}，${word} ${fmtMoney(Math.abs(r.diff))}`;
}

/** Lines for the receipt: every input and step, so the tenant (and landlord) can follow it. */
export function detailLines(r) {
  const lines = [`你的電表：${fmtInt(r.usageKwh)} 度`];
  if (r.publicKwh100) lines.push(`公電分攤：${kwhText(r.publicKwh100)} 度`);
  lines.push(`計費度數：${billedKwhText(r)}`);
  if (r.mode === 'taipower') {
    const season = `${r.months === 1 ? '單月' : '雙月'}・${SEASON_SHORT[r.season]}`;
    lines.push(r.reference.source === 'bill'
      ? `台電帳單：${fmtInt(r.totalKwh)} 度／${fmtMoney(r.reference.total)}`
      : `台電帳單：${fmtInt(r.totalKwh)} 度／約 ${fmtMoney(r.reference.total)}（依累進費率估算，${season}）`);
    lines.push(`台電每度平均：${fmtMoney(r.reference.total)} ÷ ${fmtInt(r.totalKwh)} 度 = ${avgText(r.legal.avg)} 元`);
  } else {
    lines.push(`房東每度收：${fmtCents(r.priceCents)} 元`);
  }
  lines.push(`應收：${formulaText(r)}`);
  lines.push(`房東收：${fmtMoney(r.charged)}`);
  return lines;
}

/** Secondary reference: how the per-kWh price compares with the bill's average (the legal cap). */
export function legalText(r) {
  const { legal } = r;
  if (r.mode === 'taipower') return `照台電帳單平均電價計算，每度 ${avgText(legal.avg)} 元，就等於合法上限，不會超過。`;
  if (legal.kind === 'bill') {
    const est = r.reference.source === 'estimated' ? '（帳單金額為估算）' : '';
    return legal.overCap
      ? `每度 ${fmtCents(r.priceCents)} 元，高於這期台電帳單每度平均電價 ${avgText(legal.avg)} 元${est}。113年7月15日起簽的租約，每度不得超過這個平均電價。`
      : `每度 ${fmtCents(r.priceCents)} 元，沒有超過這期台電帳單每度平均電價 ${avgText(legal.avg)} 元${est}。`;
  }
  return `沒填台電帳單，先給你一個範圍：一般分租${r.months === 1 ? '單月' : '雙月'}總用電 ${fmtInt(legal.loKwh)}–${fmtInt(legal.hiKwh)} 度，`
    + `台電${SEASON_SHORT[r.season]}每度平均約 ${centsText(legal.loCents)}–${centsText(legal.hiCents)} 元。填上帳單總度數就能確定。`;
}

/**
 * The polite message a tenant sends when the amount does not match. Asks, never accuses, shows the working
 * and leaves room for "I got it wrong". `checkLink` is this check, `toolLink` the landlord splitter.
 */
export function landlordMessage(r, { checkLink = '', toolLink = '' } = {}) {
  const out = ['房東您好，想跟您確認一下這期的電費金額。'];
  out.push(`這期收我 ${fmtMoney(r.charged)}；我自己算了一下：${r.publicKwh100 ? `我的電表 ${fmtInt(r.usageKwh)} 度＋公電分攤 ${kwhText(r.publicKwh100)} 度，` : ''}${formulaText(r)}。`);
  if (r.verdict === 'over') {
    out.push(`兩邊差了 ${fmtMoney(r.diff)}，想請您幫我看一下，是不是度數或公電的算法跟我不一樣？`);
  } else {
    out.push(`好像比我算的少了 ${fmtMoney(-r.diff)}，怕您算錯吃虧，跟您說一聲。`);
  }
  if (r.mode === 'taipower' && r.reference.source === 'estimated') out.push('上面台電帳單金額是我估算的，方便的話想看一下實際帳單。');
  out.push('如果是我算錯了，也請跟我說，謝謝您！');
  if (checkLink) out.push(`我的核對明細：${checkLink}`);
  if (toolLink) out.push(`有一個免費工具可以直接照台電帳單分攤各房電費：${toolLink}`);
  return out.join('\n');
}

/** Short text a tenant shares with friends or a group: the result plus the link to check their own. */
export function shareText(r, link) {
  return [`我核對了這期電費：${verdictText(r)}。`, `30 秒自己核對：${link}`, `※ ${DISCLAIMER}`].join('\n');
}

// ── Shareable link: the check's inputs in the URL fragment (never sent to a server) ─────────────────
const KEYS = { charged: 'a', usage: 'u', publicKwh: 'ps', mode: 'm', price: 'p', totalKwh: 'tk', billAmount: 'tb', months: 'mo', season: 'se' };
const CODES = { mode: { taipower: 't', price: 'p' }, season: { summer: 's', nonSummer: 'n' } };

export function encodeCheck(raw) {
  const params = new URLSearchParams({ c: '2' });
  for (const [k, short] of Object.entries(KEYS)) {
    const v = normalise(raw[k]).replace(/[，,]/g, '');
    if (v) params.set(short, CODES[k]?.[v] ?? v);
  }
  return params.toString();
}

export const isCheckHash = (hash) => /^#?c=2(&|$)/.test(String(hash ?? ''));

/** Fragment → form strings (only well-formed values; the page recomputes everything from them). */
export function decodeCheck(hash) {
  const params = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
  if (params.get('c') !== '2') return null;
  const num = (k, re = /^\d{1,7}$/) => (re.test(params.get(k) ?? '') ? params.get(k) : '');
  return {
    charged: num('a'),
    usage: num('u'),
    publicKwh: num('ps', /^\d{1,6}(\.\d{1,2})?$/),
    mode: params.get('m') === 't' ? 'taipower' : 'price',
    price: num('p', /^\d{1,3}(\.\d{1,2})?$/),
    totalKwh: num('tk'),
    billAmount: num('tb'),
    months: params.get('mo') === '1' ? '1' : '2',
    season: params.get('se') === 's' ? 'summer' : 'nonSummer',
  };
}

export const RATE_SOURCE = `費率依據：${RATES.name}（查核日 ${RATES.verifiedOn}）`;
