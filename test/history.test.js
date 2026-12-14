// Item 6: period history in localStorage only. A fake storage stands in for the browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeSplit } from '../src/calc.js';
import {
  STORAGE_KEY, MAX_ENTRIES, loadHistory, saveEntry, deleteEntry, entryFrom, nextPeriodSeed, usageSeries,
} from '../src/history.js';

const fakeStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m };
};

const rooms = [{ name: 'A', prev: 1000, curr: 1200 }, { name: 'B', prev: 500, curr: 750 }, { name: 'C', prev: 0, curr: 275 }];
const r = computeSplit({ months: 2, season: 'nonSummer', totalKwh: 800, billAmount: 1815, publicKwh: null, mode: 'taipower', custom: {}, rooms });
const raw = {
  periodStart: '2026-10-15', periodEnd: '2026-12-14', periodLabel: '115年10/15–12/14',
  pricing: 'flat', flat: '', summer: '', nonSummer: '', totalKwh: '800', billAmount: '1815', publicKwh: '',
};
const typed = { totalKwh: true, billAmount: true, publicKwh: false, periodLabel: false };
const entry = (over = {}) => ({ ...entryFrom(raw, typed, r, '2026-12-14T08:00:00.000Z'), ...over });

test('entryFrom keeps readings, amounts and only the typed bill fields', () => {
  const e = entryFrom(raw, typed, r, 'T');
  assert.equal(e.mode, 'taipower');
  assert.deepEqual(e.rooms, [
    { name: 'A', prev: 1000, curr: 1200, amount: 510 },
    { name: 'B', prev: 500, curr: 750, amount: 624 },
    { name: 'C', prev: 0, curr: 275, amount: 681 },
  ]);
  assert.equal(e.totalKwh, '800');
  assert.equal(e.publicKwh, '');
  assert.equal(e.publicKwhUsed, 75);
  assert.equal(e.collected, 1815);
  assert.equal(e.labelManual, false);
});

test('save, reload, replace the same period, newest first', () => {
  const st = fakeStorage();
  assert.deepEqual(loadHistory(st), []);
  assert.ok(saveEntry(st, entry()).ok);
  assert.ok(saveEntry(st, entry({ start: '2026-08-15', end: '2026-10-14', label: '115年8/15–10/14' })).ok);
  const again = saveEntry(st, entry({ collected: 1800 }));
  assert.equal(again.list.length, 2);
  assert.deepEqual(again.list.map((e) => e.id), ['2026-10-15_2026-12-14', '2026-08-15_2026-10-14']);
  assert.equal(loadHistory(st)[0].collected, 1800);
});

test('history is capped, and corrupt or tampered data reads as empty or is dropped', () => {
  const st = fakeStorage();
  for (let m = 1; m <= MAX_ENTRIES + 3; m++) {
    const d = new Date(Date.UTC(2020, m, 1)).toISOString().slice(0, 10);
    saveEntry(st, entry({ start: d, end: d }));
  }
  assert.equal(loadHistory(st).length, MAX_ENTRIES);
  st.setItem(STORAGE_KEY, '{not json');
  assert.deepEqual(loadHistory(st), []);
  st.setItem(STORAGE_KEY, JSON.stringify([entry(), { ...entry(), start: 'x' }, { ...entry(), rooms: [{ name: 'A', prev: 5, curr: 1, amount: 1 }] }]));
  assert.equal(loadHistory(st).length, 1);
  assert.deepEqual(loadHistory(null), []);
});

test('a browser that refuses storage gives a message instead of throwing', () => {
  const blocked = { getItem: () => null, setItem: () => { throw new Error('QuotaExceeded'); } };
  const res = saveEntry(blocked, entry());
  assert.equal(res.ok, false);
  assert.match(res.message, /不允許儲存/);
});

test('delete removes one period', () => {
  const st = fakeStorage();
  saveEntry(st, entry());
  saveEntry(st, entry({ start: '2026-08-15', end: '2026-10-14' }));
  assert.deepEqual(deleteEntry(st, '2026-10-15_2026-12-14').list.map((e) => e.id), ['2026-08-15_2026-10-14']);
});

test('next period: starts the day after, same rooms and pricing, 上期 = last 本期, rest blank', () => {
  const seed = nextPeriodSeed(loadHistory((() => { const st = fakeStorage(); saveEntry(st, entry()); return st; })())[0]);
  assert.equal(seed.start, '2026-12-15');
  assert.equal(seed.end, '');
  assert.equal(seed.mode, 'taipower');
  assert.deepEqual(seed.rooms, [{ name: 'A', prev: '1200', curr: '' }, { name: 'B', prev: '750', curr: '' }, { name: 'C', prev: '275', curr: '' }]);
});

test('usage over time: each room by name, oldest first, missing room is null', () => {
  const st = fakeStorage();
  saveEntry(st, entry({ start: '2026-08-15', end: '2026-10-14', label: 'P1', rooms: [{ name: 'A', prev: 800, curr: 1000, amount: 1 }, { name: 'B', prev: 300, curr: 500, amount: 1 }] }));
  saveEntry(st, entry({ label: 'P2' }));
  const series = usageSeries(loadHistory(st));
  assert.deepEqual(series.periods.map((p) => p.label), ['P1', 'P2']);
  assert.deepEqual(series.rooms, [
    { name: 'A', kwh: [200, 200] },
    { name: 'B', kwh: [200, 250] },
    { name: 'C', kwh: [null, 275] },
  ]);
});
