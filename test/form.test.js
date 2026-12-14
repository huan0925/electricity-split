import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toInput, toInt } from '../src/form.js';
import { computeSplit } from '../src/calc.js';

test('toInt accepts plain, comma-grouped and full-width digits; rejects blanks and decimals', () => {
  assert.equal(toInt('1200'), 1200);
  assert.equal(toInt(' 1,200 '), 1200);
  assert.equal(toInt('１２００'), 1200);
  assert.ok(Number.isNaN(toInt('')));
  assert.ok(Number.isNaN(toInt('12.5')));
  assert.ok(Number.isNaN(toInt('-3')));
});

test('toInput maps raw form strings to an engine input that yields the reference split', () => {
  const input = toInput({
    months: '2', season: 'nonSummer', totalKwh: '800', billAmount: '1,815', mode: 'taipower',
    pricing: 'flat', flat: '', summer: '', nonSummer: '',
    rooms: [
      { name: ' A ', prev: '1000', curr: '1200' },
      { name: '', prev: '500', curr: '750' },
      { name: 'C', prev: '0', curr: '275' },
    ],
  });
  assert.equal(input.months, 2);
  assert.equal(input.billAmount, 1815);
  assert.equal(input.rooms[0].name, 'A');
  const r = computeSplit(input);
  assert.deepEqual(r.rooms.map((x) => x.amount), [510, 624, 681]);
  assert.equal(r.rooms[1].name, '房間2');
});

test('blank bill amount becomes null (estimate); full-width price is normalised', () => {
  const input = toInput({
    months: '1', season: 'summer', totalKwh: '100', billAmount: '  ', mode: 'custom',
    pricing: 'flat', flat: '５．５', summer: '', nonSummer: '', rooms: [{ name: 'A', prev: '0', curr: '100' }],
  });
  assert.equal(input.billAmount, null);
  assert.equal(input.custom.flat, '5.5');
  assert.equal(computeSplit(input).priceCents, 550);
});

test('a comma in a price is rejected, not read as a thousands separator', () => {
  const input = toInput({
    months: '1', season: 'summer', totalKwh: '100', billAmount: '', mode: 'custom',
    pricing: 'flat', flat: '2,26', summer: '', nonSummer: '', rooms: [{ name: 'A', prev: '0', curr: '100' }],
  });
  assert.deepEqual(computeSplit(input).errors.map((e) => e.code), ['PRICE']);
});

test('blank total and public kWh become null; a typed public kWh is parsed', () => {
  const raw = {
    months: '2', season: 'nonSummer', totalKwh: '', publicKwh: '７５', billAmount: '', mode: 'taipower',
    pricing: 'flat', flat: '', summer: '', nonSummer: '', rooms: [{ name: 'A', prev: '0', curr: '725' }],
  };
  const input = toInput(raw);
  assert.equal(input.totalKwh, null);
  assert.equal(input.publicKwh, 75);
  assert.equal(toInput({ ...raw, publicKwh: ' ' }).publicKwh, null);
  assert.ok(Number.isNaN(toInput({ ...raw, publicKwh: 'abc' }).publicKwh));
  assert.equal(computeSplit(input).totalKwh, 800);
});
