// Billing-period history, kept only in this browser (localStorage). Nothing is uploaded. Pure apart from
// the `storage` object passed in (window.localStorage in the page, a fake in tests).
import { MAX_ROOMS } from './calc.js';
import { dayNumber, nextDay } from './period.js';

export const STORAGE_KEY = 'electricity-split:history:v1';
export const MAX_ENTRIES = 24; // four years of bimonthly bills

const str = (x, max = 40) => (typeof x === 'string' ? x.slice(0, max) : '');
const nonNegInt = (x) => Number.isInteger(x) && x >= 0;

/** Keeps only well-formed entries, so a hand-edited or old store can never break the page. */
function clean(e) {
  if (!e || typeof e !== 'object' || dayNumber(e.start) === null || dayNumber(e.end) === null) return null;
  if (!Array.isArray(e.rooms) || e.rooms.length < 1 || e.rooms.length > MAX_ROOMS) return null;
  const rooms = e.rooms.map((r) => ({ name: str(r?.name), prev: r?.prev, curr: r?.curr, amount: r?.amount }));
  if (!rooms.every((r) => r.name && nonNegInt(r.prev) && nonNegInt(r.curr) && r.curr >= r.prev && nonNegInt(r.amount))) return null;
  return {
    id: `${e.start}_${e.end}`,
    start: e.start,
    end: e.end,
    label: str(e.label),
    labelManual: e.labelManual === true,
    mode: e.mode === 'custom' ? 'custom' : 'taipower',
    pricing: e.pricing === 'seasonal' ? 'seasonal' : 'flat',
    flat: str(e.flat, 10), summer: str(e.summer, 10), nonSummer: str(e.nonSummer, 10),
    months: e.months === 1 ? 1 : 2,
    season: e.season === 'summer' ? 'summer' : 'nonSummer',
    // Only values the landlord typed; blank ones are derived again on load.
    totalKwh: str(e.totalKwh, 12), billAmount: str(e.billAmount, 12), publicKwh: str(e.publicKwh, 12),
    rooms,
    totalKwhUsed: nonNegInt(e.totalKwhUsed) ? e.totalKwhUsed : null,
    publicKwhUsed: nonNegInt(e.publicKwhUsed) ? e.publicKwhUsed : null,
    collected: nonNegInt(e.collected) ? e.collected : null,
    savedAt: str(e.savedAt, 30),
  };
}

const byEndDesc = (a, b) => (a.end < b.end ? 1 : a.end > b.end ? -1 : a.start < b.start ? 1 : -1);

/** Newest period first. Never throws: a blocked or corrupt store reads as empty. */
export function loadHistory(storage) {
  try {
    const list = JSON.parse(storage?.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(list) ? list.map(clean).filter(Boolean).sort(byEndDesc) : [];
  } catch {
    return [];
  }
}

function write(storage, list) {
  storage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, MAX_ENTRIES)));
}

/**
 * Saves (or replaces) the period with the same start and end. Returns {ok, list} or {ok:false, message}
 * when the browser refuses storage (private mode, some in-app browsers).
 */
export function saveEntry(storage, entry) {
  const e = clean(entry);
  if (!e) return { ok: false, message: '這期資料不完整，無法儲存' };
  try {
    const list = [e, ...loadHistory(storage).filter((x) => x.id !== e.id)].sort(byEndDesc);
    write(storage, list);
    return { ok: true, list: loadHistory(storage) };
  } catch {
    return { ok: false, message: '這個瀏覽器不允許儲存（可能是無痕模式），紀錄沒有存下來' };
  }
}

export function deleteEntry(storage, id) {
  try {
    write(storage, loadHistory(storage).filter((x) => x.id !== id));
    return { ok: true, list: loadHistory(storage) };
  } catch {
    return { ok: false, message: '無法刪除紀錄' };
  }
}

/**
 * The entry to store for a finished split. `raw` is the form (strings), `typed` says which data-auto
 * fields the landlord typed, `r` is the ok computeSplit result.
 */
export function entryFrom(raw, typed, r, savedAt = new Date().toISOString()) {
  return {
    start: raw.periodStart,
    end: raw.periodEnd,
    label: raw.periodLabel.trim(),
    labelManual: Boolean(typed.periodLabel),
    mode: r.mode,
    pricing: raw.pricing,
    flat: raw.flat, summer: raw.summer, nonSummer: raw.nonSummer,
    months: r.months,
    season: r.season,
    totalKwh: typed.totalKwh ? raw.totalKwh : '',
    billAmount: typed.billAmount ? raw.billAmount : '',
    publicKwh: typed.publicKwh ? raw.publicKwh : '',
    rooms: r.rooms.map((x) => ({ name: x.name, prev: x.prev, curr: x.curr, amount: x.amount })),
    totalKwhUsed: r.totalKwh,
    publicKwhUsed: r.publicKwh,
    collected: r.collected,
    savedAt,
  };
}

/**
 * Next period from the latest saved one: starts the day after it ended, same rooms and pricing, and
 * each room's 上期讀數 is last period's 本期讀數. Bill numbers and 本期讀數 start blank.
 */
export function nextPeriodSeed(latest) {
  return {
    start: nextDay(latest.end),
    end: '',
    mode: latest.mode,
    pricing: latest.pricing,
    flat: latest.flat, summer: latest.summer, nonSummer: latest.nonSummer,
    months: latest.months,
    rooms: latest.rooms.map((r) => ({ name: r.name, prev: String(r.curr), curr: '' })),
  };
}

/**
 * Each room's own kWh over the last `limit` periods, oldest first, matched by room name. Rooms are listed
 * in the newest period's order; a period without that room gives null.
 */
export function usageSeries(list, limit = 6) {
  const periods = list.slice(0, limit).reverse();
  const names = list.length ? list[0].rooms.map((r) => r.name) : [];
  return {
    periods: periods.map((p) => ({ id: p.id, label: p.label || p.start, publicKwh: p.publicKwhUsed })),
    rooms: names.map((name) => ({
      name,
      kwh: periods.map((p) => {
        const room = p.rooms.find((r) => r.name === name);
        return room ? room.curr - room.prev : null;
      }),
    })),
  };
}
