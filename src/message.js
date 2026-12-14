// Builds the plain-text message the landlord pastes into LINE.
import { RATES } from './rates.js';
import { roundHalfUp } from './calc.js';

const groupThousands = (intStr) => intStr.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** Exact num/den rounded half-up to `decimals`, trailing zeros trimmed, thousands grouped. */
export function fmtRatio(num, den, decimals = 2) {
  const scale = 10 ** decimals;
  const sign = num < 0 ? '−' : '';
  const scaled = roundHalfUp(Math.abs(num) * scale, den);
  const int = Math.floor(scaled / scale);
  const frac = String(scaled % scale).padStart(decimals, '0').replace(/0+$/, '');
  return sign + groupThousands(String(int)) + (frac ? `.${frac}` : '');
}

export const fmtInt = (n) => fmtRatio(n, 1, 0);
export const fmtMoney = (n) => `$${fmtInt(n)}`;
export const fmtCents = (c) => fmtRatio(c, 100, 2);
const signedMoney = (n) => (n > 0 ? `+$${fmtInt(n)}` : n < 0 ? `−$${fmtInt(-n)}` : '$0');

const SEASON_SHORT = { summer: '夏月', nonSummer: '非夏月' };
const MONTHS_LABEL = { 1: '單月', 2: '雙月' };

export const avgPriceText = (r) => fmtRatio(r.cap.num, r.cap.den, 4);
export const publicShareText = (r) => fmtRatio(r.publicKwh, r.roomCount, 2);

/** "800 − 725 = 75 度" when derived from the bill; "75 度（公共電表）" when entered. */
export function publicKwhText(r) {
  if (r.publicSource === 'derived') return `${fmtInt(r.totalKwh)} − ${fmtInt(r.roomKwhSum)} = ${fmtInt(r.publicKwh)} 度`;
  const total = r.totalSource === 'derived' ? `；總度數 = 各房 ${fmtInt(r.roomKwhSum)} + 公共 ${fmtInt(r.publicKwh)} = ${fmtInt(r.totalKwh)} 度` : '';
  return `${fmtInt(r.publicKwh)} 度（公共電表${total}）`;
}

/** "(200 + 25) 度 × $1,815 ÷ 800 度 = 510.47 → $510（尾差 +1）" — same text on the page and in LINE. */
export function roomFormulaText(r, room) {
  const rate = r.mode === 'custom'
    ? `${fmtCents(r.priceCents)} 元`
    : `${fmtMoney(r.reference.total)} ÷ ${fmtInt(r.totalKwh)} 度`;
  const adj = room.adjustment ? `（尾差 +${room.adjustment}）` : '';
  return `(${fmtInt(room.kwh)} + ${publicShareText(r)}) 度 × ${rate} = ${fmtRatio(room.rawNum, room.rawDen, 2)} → ${fmtMoney(room.amount)}${adj}`;
}

export function readingsText(room) {
  return `電表 ${fmtInt(room.prev)} → ${fmtInt(room.curr)}，自用 ${fmtInt(room.kwh)} 度`;
}

/** Custom mode: "800 度 × 5 元 = $4,000" — the amount the rooms add up to. */
export const chargeText = (r) => `${fmtInt(r.totalKwh)} 度 × ${fmtCents(r.priceCents)} 元 = ${fmtMoney(r.charge.total)}`;

const referenceName = (r) => (r.reference.source === 'bill' ? '台電帳單' : '台電帳單估算');

export function reconcileText(r) {
  if (r.mode === 'custom') {
    const vs = `${referenceName(r)} ${fmtMoney(r.reference.total)}，差額 ${signedMoney(r.collectedMinusReference)}`;
    return `合計 ${fmtMoney(r.collected)} ＝ ${chargeText(r)}（${vs}）`;
  }
  return r.collectedMinusReference === 0
    ? `合計 ${fmtMoney(r.collected)} ＝ 台電帳單 ${fmtMoney(r.reference.total)}`
    : `合計 ${fmtMoney(r.collected)}（台電帳單 ${fmtMoney(r.reference.total)}，差額 ${signedMoney(r.collectedMinusReference)}）`;
}

/** Custom mode only: the cap check sentence, prefixed 「符合上限：」 or 「超過上限：」. */
export function complianceText(r, { withTotal = true } = {}) {
  const price = fmtCents(r.priceCents);
  const avg = avgPriceText(r);
  if (!r.compliance.overcharge) return `符合上限：每度 ${price} 元 ≤ 台電當期每度平均電價 ${avg} 元`;
  const excessTotal = withTotal && r.collectedMinusReference > 0 ? `，本期合計比帳單多收 ${fmtMoney(r.collectedMinusReference)}` : '';
  return `超過上限：每度 ${price} 元高於台電當期每度平均電價 ${avg} 元（每度多收 ${fmtRatio(r.compliance.excessNum, r.compliance.excessDen, 4)} 元）${excessTotal}。`
    + `113年7月15日起簽訂之租約，每度最高可收 ${fmtCents(r.cap.maxLegalCents)} 元。`;
}

export const DISCLAIMER = '本工具僅供試算參考，不構成法律意見，實際應以台電帳單及契約為準。';

/**
 * The season is shown only where it was used: Taipower mode, seasonal custom prices, or an estimated bill.
 * A year-round custom price hides the season picker, so an entered bill has no season to report.
 */
const seasonUsed = (r) => r.mode !== 'custom' || r.customPricing === 'seasonal' || r.reference.source === 'estimated';

export const billSuffixText = (r) => (seasonUsed(r)
  ? `${MONTHS_LABEL[r.months]}・${SEASON_SHORT[r.season]}` : MONTHS_LABEL[r.months]);

/** "台電帳單：800 度／$1,815（雙月・非夏月）", or the estimated wording. */
export function billLineText(r) {
  return r.reference.source === 'bill'
    ? `台電帳單：${fmtInt(r.totalKwh)} 度／${fmtMoney(r.reference.total)}（${billSuffixText(r)}）`
    : `台電帳單：${fmtInt(r.totalKwh)} 度／約 ${fmtMoney(r.reference.total)}（依累進費率估算，${billSuffixText(r)}）`;
}

/** "每度收費：5 元（房東自訂，全年同價）" or "…（房東自訂，夏月價）". */
export function priceLineText(r) {
  const kind = r.customPricing === 'seasonal' ? `${SEASON_SHORT[r.season]}價` : '全年同價';
  return `每度收費：${fmtCents(r.priceCents)} 元（房東自訂，${kind}）`;
}

export const avgLineText = (r) => `每度平均電價：${fmtMoney(r.reference.total)} ÷ ${fmtInt(r.totalKwh)} 度 = ${avgPriceText(r)} 元`;

export function formatLineMessage(r, { periodLabel = '' } = {}) {
  if (!r?.ok) return '';
  const n = r.roomCount;
  const label = String(periodLabel ?? '').trim();
  const out = [];

  out.push(`${label ? `${label} ` : ''}電費分攤`);
  out.push(billLineText(r));
  out.push(avgLineText(r));
  if (r.mode === 'custom') {
    out.push(priceLineText(r));
    out.push(`應收總額：${chargeText(r)}`);
  }
  out.push(`公共用電：${publicKwhText(r)}，${n} 間平分，每間 ${publicShareText(r)} 度`);
  out.push('');

  for (const room of r.rooms) {
    out.push(`【${room.name}】${fmtMoney(room.amount)}`);
    out.push(`  ${readingsText(room)}`);
    out.push(`  ${roomFormulaText(r, room)}`);
  }
  out.push('');
  out.push(reconcileText(r));
  out.push(r.mode === 'custom' ? complianceText(r) : '收費方式：依台電帳單每度平均電價分攤，未加價。');
  out.push(`費率依據：${RATES.name}（查核日 ${RATES.verifiedOn}）`);
  out.push(`※ 由分表電費分攤工具試算。${DISCLAIMER}`);
  return out.join('\n');
}
