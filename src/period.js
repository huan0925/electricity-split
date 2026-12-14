// Billing period picked on a calendar: day count, 單月/雙月 and the season follow from the dates. Pure, no DOM.
// Dates are 'YYYY-MM-DD' strings (what <input type="date"> gives) and are handled as UTC days, so the
// result never depends on the phone's time zone.
import { RATES } from './rates.js';

const DAY = 86400000;
export const MAX_PERIOD_DAYS = 70; // a bimonthly Taipower period is 59–62 days; anything longer is a typo
const MONTHLY_MAX_DAYS = 45;

/** 'YYYY-MM-DD' → UTC day number, or null for anything that is not a real calendar date. */
export function dayNumber(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  return back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d ? t / DAY : null;
}

const isoOf = (day) => new Date(day * DAY).toISOString().slice(0, 10);
const partsOf = (day) => { const d = new Date(day * DAY); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; };

/** The day after `iso` (the next period starts the day after this one ends), or '' if invalid. */
export function nextDay(iso) {
  const n = dayNumber(iso);
  return n === null ? '' : isoOf(n + 1);
}

/** "115年10/15–12/14"; across a year "114年12/15–115年2/13" (民國年, as on the Taipower bill). */
export function periodLabelText(startIso, endIso) {
  const a = partsOf(dayNumber(startIso));
  const b = partsOf(dayNumber(endIso));
  const roc = (y) => `${y - 1911}年`;
  return a.y === b.y
    ? `${roc(a.y)}${a.m}/${a.d}–${b.m}/${b.d}`
    : `${roc(a.y)}${a.m}/${a.d}–${roc(b.y)}${b.m}/${b.d}`;
}

/**
 * Both dates inclusive. Returns {ok:true, days, months, season, summerDays, nonSummerDays, straddles, label}
 * or {ok:false, message} (blank dates give {ok:false, message:''}: nothing to say yet).
 * The season is the one with more days; a tie goes to non-summer. Taipower prorates a straddling bill by
 * days, so that case is flagged and the split still uses the real bill amount.
 */
export function periodInfo(startIso, endIso) {
  if (!startIso || !endIso) return { ok: false, message: '' };
  const start = dayNumber(startIso);
  const end = dayNumber(endIso);
  if (start === null || end === null) return { ok: false, message: '帳期日期格式不正確' };
  if (end < start) return { ok: false, message: '帳期結束日不可早於開始日' };
  const days = end - start + 1;
  if (days > MAX_PERIOD_DAYS) return { ok: false, message: `帳期 ${days} 天，超過兩個月（${MAX_PERIOD_DAYS} 天），請檢查日期` };
  let summerDays = 0;
  for (let d = start; d <= end; d++) if (RATES.summerMonths.includes(partsOf(d).m)) summerDays += 1;
  const nonSummerDays = days - summerDays;
  return {
    ok: true,
    days,
    months: days <= MONTHLY_MAX_DAYS ? 1 : 2,
    season: summerDays > nonSummerDays ? 'summer' : 'nonSummer',
    summerDays,
    nonSummerDays,
    straddles: summerDays > 0 && nonSummerDays > 0,
    label: periodLabelText(startIso, endIso),
  };
}

/**
 * "61 天・雙月・非夏月", plus the split when the period crosses 6/1 or 10/1.
 * With a year-round custom price the season is irrelevant: just "61 天・雙月".
 */
export function periodSummaryText(info, { seasonless = false } = {}) {
  if (!info.ok) return info.message;
  if (seasonless) return `${info.days} 天・${info.months === 1 ? '單月' : '雙月'}（依日期自動判斷）`;
  const season = info.season === 'summer' ? '夏月' : '非夏月';
  const base = `${info.days} 天・${info.months === 1 ? '單月' : '雙月'}・${season}（依日期自動判斷）`;
  if (!info.straddles) return base;
  return `${base}。這期跨夏月 ${info.summerDays} 天、非夏月 ${info.nonSummerDays} 天，台電會依天數分算；`
    + '累進試算以天數較多的季別估計，分攤一律以實際帳單金額為準。';
}
