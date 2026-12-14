// Item 6: the billing period picked on a calendar sets 單／雙月, the season and the label.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { periodInfo, periodLabelText, nextDay, dayNumber, periodSummaryText } from '../src/period.js';

test('a bimonthly non-summer period: 61 days inclusive, 雙月, 非夏月, ROC label', () => {
  const p = periodInfo('2026-10-15', '2026-12-14');
  assert.deepEqual(p, {
    ok: true, days: 61, months: 2, season: 'nonSummer', summerDays: 0, nonSummerDays: 61, straddles: false,
    label: '115年10/15–12/14',
  });
});

test('a monthly summer period', () => {
  const p = periodInfo('2026-07-01', '2026-07-31');
  assert.equal(p.days, 31);
  assert.equal(p.months, 1);
  assert.equal(p.season, 'summer');
  assert.equal(p.straddles, false);
});

test('45 days is still 單月, 46 days is 雙月', () => {
  assert.equal(periodInfo('2026-01-01', '2026-02-14').months, 1);
  assert.equal(periodInfo('2026-01-01', '2026-02-15').months, 2);
});

test('a period across 6/1 counts days per season; the season with more days wins', () => {
  const p = periodInfo('2026-05-10', '2026-07-09'); // May 22 days non-summer, Jun 30 + Jul 9 = 39 summer
  assert.equal(p.summerDays, 39);
  assert.equal(p.nonSummerDays, 22);
  assert.equal(p.season, 'summer');
  assert.equal(p.straddles, true);
  assert.match(periodSummaryText(p), /跨夏月 39 天、非夏月 22 天，台電會依天數分算/);
});

test('a period across 10/1 with more non-summer days is non-summer; a tie is non-summer', () => {
  assert.equal(periodInfo('2026-09-20', '2026-11-18').season, 'nonSummer'); // 11 summer, 49 non-summer
  assert.equal(periodInfo('2026-09-21', '2026-10-10').season, 'nonSummer'); // 10 / 10
});

test('across a year the label names both ROC years; leap days are real dates', () => {
  assert.equal(periodLabelText('2026-12-15', '2027-02-13'), '115年12/15–116年2/13');
  assert.equal(periodInfo('2028-02-01', '2028-02-29').days, 29);
  assert.equal(dayNumber('2027-02-29'), null);
});

test('errors: end before start, too long, bad dates; blank says nothing yet', () => {
  assert.deepEqual(periodInfo('', '2026-12-14'), { ok: false, message: '' });
  assert.match(periodInfo('2026-12-14', '2026-10-15').message, /結束日不可早於開始日/);
  assert.match(periodInfo('2026-01-01', '2026-03-20').message, /79 天，超過兩個月/);
  assert.match(periodInfo('2026-13-01', '2026-12-14').message, /格式不正確/);
});

test('the next period starts the day after the last one ended', () => {
  assert.equal(nextDay('2026-12-14'), '2026-12-15');
  assert.equal(nextDay('2026-12-31'), '2027-01-01');
  assert.equal(nextDay('2028-02-28'), '2028-02-29');
  assert.equal(nextDay('junk'), '');
});

test('seasonless summary (全年同一價) keeps days and 單／雙月, drops the season and the split', () => {
  const p = periodInfo('2026-05-10', '2026-07-09');
  const text = periodSummaryText(p, { seasonless: true });
  assert.equal(text, '61 天・雙月（依日期自動判斷）');
  assert.doesNotMatch(text, /夏月/);
  assert.equal(periodSummaryText(periodInfo('2026-10-15', '2026-11-14'), { seasonless: true }), '31 天・單月（依日期自動判斷）');
});
