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
const fmtCents = (c) => fmtRatio(c, 100, 2);
const signedMoney = (n) => (n > 0 ? `+$${fmtInt(n)}` : n < 0 ? `−$${fmtInt(-n)}` : '$0');

const SEASON_SHORT = { summer: '夏月', nonSummer: '非夏月' };
const MONTHS_LABEL = { 1: '單月', 2: '雙月' };

export function formatLineMessage(result, { periodLabel = '' } = {}) {
  if (!result?.ok) return '';
  const r = result;
  const n = r.rooms.length;
  const avg = fmtRatio(r.cap.num, r.cap.den, 4);
  const billSuffix = `${MONTHS_LABEL[r.months]}・${SEASON_SHORT[r.season]}`;
  const out = [];

  const label = String(periodLabel ?? '').trim();
  out.push(`⚡ ${label ? `${label} ` : ''}電費分攤`);
  out.push(r.reference.source === 'bill'
    ? `台電帳單：${fmtInt(r.totalKwh)} 度／${fmtMoney(r.reference.total)}（${billSuffix}）`
    : `台電帳單：${fmtInt(r.totalKwh)} 度／約 ${fmtMoney(r.reference.total)}（依累進費率估算，${billSuffix}）`);
  out.push(`每度平均電價：${fmtMoney(r.reference.total)} ÷ ${fmtInt(r.totalKwh)} 度 = ${avg} 元`);
  if (r.mode === 'custom') {
    const kind = r.customPricing === 'seasonal'
      ? `${SEASON_SHORT[r.season]}價` : '全年同價';
    out.push(`每度收費：${fmtCents(r.priceCents)} 元（房東自訂，${kind}）`);
  }
  const share = fmtRatio(r.publicKwh, n, 2);
  out.push(`公共用電：${fmtInt(r.totalKwh)} − ${fmtInt(r.roomKwhSum)} = ${fmtInt(r.publicKwh)} 度，${n} 間平分，每間 ${share} 度`);
  out.push('');

  for (const room of r.rooms) {
    const used = `(${fmtInt(room.kwh)} + ${share}) 度`;
    const rate = r.mode === 'custom'
      ? `${fmtCents(r.priceCents)} 元`
      : `${fmtMoney(r.reference.total)} ÷ ${fmtInt(r.totalKwh)} 度`;
    const adj = room.adjustment ? `（尾差 +${room.adjustment}）` : '';
    out.push(`【${room.name}】${fmtMoney(room.amount)}`);
    out.push(`  電表 ${fmtInt(room.prev)} → ${fmtInt(room.curr)}，自用 ${fmtInt(room.kwh)} 度`);
    out.push(`  ${used} × ${rate} = ${fmtRatio(room.rawNum, room.rawDen, 2)} → ${fmtMoney(room.amount)}${adj}`);
  }
  out.push('');

  if (r.collectedMinusReference === 0) {
    out.push(`合計 ${fmtMoney(r.collected)} ＝ 台電帳單 ${fmtMoney(r.reference.total)} ✔`);
  } else {
    out.push(`合計 ${fmtMoney(r.collected)}（台電帳單 ${fmtMoney(r.reference.total)}，差額 ${signedMoney(r.collectedMinusReference)}）`);
  }

  if (r.mode === 'taipower') {
    out.push('收費方式：依台電帳單每度平均電價分攤，未加價。');
  } else if (r.compliance.overcharge) {
    out.push(`⚠ 每度 ${fmtCents(r.priceCents)} 元高於台電當期每度平均電價 ${avg} 元（每度多收 ${fmtRatio(r.compliance.excessNum, r.compliance.excessDen, 4)} 元）。113年7月15日起簽訂之租約，每度最高可收 ${fmtCents(r.cap.maxLegalCents)} 元。`);
  } else {
    out.push(`✔ 每度 ${fmtCents(r.priceCents)} 元 ≤ 台電當期每度平均電價 ${avg} 元`);
  }

  out.push(`費率依據：${RATES.name}（查核日 ${RATES.verifiedOn}）`);
  out.push('※ 本訊息由分表電費分攤工具試算，僅供參考，實際以台電帳單及租約為準。');
  return out.join('\n');
}
