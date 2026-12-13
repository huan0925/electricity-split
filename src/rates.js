// 台電 表燈（住商）非時間電價 — 住宅用 累進費率. Rates in cents (NT$0.01) per kWh.
// Update this file (and test/progressive.test.js) when Taipower announces new rates.
export const RATES = Object.freeze({
  name: '台電表燈非時間電價（住宅用）',
  verifiedOn: '2026-12-13',
  note: '2026年10月電價審議會決議凍漲，沿用現行費率；12月審議會結果如有調整，自2027年1月1日起適用。',
  // Monthly tier upper bounds in kWh; null = no upper bound. Bimonthly bills multiply by 2.
  tierUpperKwh: Object.freeze([120, 330, 500, 700, 1000, null]),
  summerCents: Object.freeze([178, 255, 380, 514, 644, 886]),
  nonSummerCents: Object.freeze([178, 226, 313, 424, 527, 703]),
  summerMonths: Object.freeze([6, 7, 8, 9]),
});

export function seasonForMonth(month) {
  return RATES.summerMonths.includes(month) ? 'summer' : 'nonSummer';
}
