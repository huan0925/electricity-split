// Converts raw form strings into the engine's input shape. Pure, no DOM.

/** Full-width digits and dots (common from Chinese IMEs) → ASCII; whitespace removed. */
export function normalise(value) {
  return String(value ?? '')
    .replace(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0))
    .replace(/[．。]/g, '.')
    .replace(/\s/g, '');
}

/** Integers may be comma-grouped ("1,200"); prices may not ("2,26" must be rejected, not read as 226). */
const normaliseInt = (value) => normalise(value).replace(/[，,]/g, '');

/** Non-negative integer, or NaN (blank, decimal, negative, junk) so validation flags it. */
export function toInt(value) {
  const s = normaliseInt(value);
  return /^\d+$/.test(s) ? Number(s) : NaN;
}

export function toInput(raw) {
  const bill = normaliseInt(raw.billAmount);
  return {
    months: raw.months === '1' ? 1 : 2,
    season: raw.season === 'summer' ? 'summer' : 'nonSummer',
    totalKwh: toInt(raw.totalKwh),
    billAmount: bill === '' ? null : toInt(bill),
    mode: raw.mode === 'custom' ? 'custom' : 'taipower',
    custom: {
      pricing: raw.pricing === 'seasonal' ? 'seasonal' : 'flat',
      flat: normalise(raw.flat),
      summer: normalise(raw.summer),
      nonSummer: normalise(raw.nonSummer),
    },
    rooms: raw.rooms.map((r) => ({ name: String(r.name ?? '').trim(), prev: toInt(r.prev), curr: toInt(r.curr) })),
  };
}
