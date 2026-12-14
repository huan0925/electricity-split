// Per-room sharing: one room's bill as a LINE message and as a link that carries the bill in the URL
// fragment (after #), so a tenant sees only their own bill and nothing is stored or sent to a server.
// The tenant gets their own kWh, the public share, the per-kWh price and their amount. The whole-building
// Taipower bill stays with the landlord: v=2 links carry only the price, never the bill's kWh or total.
import { fmtInt, fmtMoney, fmtCents, fmtRatio, publicShareText, readingsText, DISCLAIMER } from './message.js';

const VERSION = '2';
const MAX_TEXT = 40;
const gcd = (a, b) => (b ? gcd(b, a % b) : a);

/** The integers one room's bill needs; everything else (kWh, formula) is recomputed from them. */
export function roomShareData(r, index, { periodLabel = '' } = {}) {
  const room = r.rooms[index];
  const custom = r.mode === 'custom';
  // Taipower mode: the price is bill ÷ kWh, sent as the reduced fraction so neither number is in the link.
  const g = custom ? 1 : gcd(r.reference.total, r.totalKwh) || 1;
  return {
    p: String(periodLabel ?? '').trim().slice(0, MAX_TEXT),
    n: room.name.slice(0, MAX_TEXT),
    s: room.prev, e: room.curr,
    pk: r.publicKwh, pm: r.publicSource === 'meter' ? 1 : 0,
    rc: r.roomCount,
    se: r.season === 'summer' ? 's' : 'n',
    m: custom ? 'c' : 't',
    ...(custom
      ? { pc: r.priceCents, cp: r.customPricing === 'seasonal' ? 's' : 'f' }
      : { pn: r.reference.total / g, pd: r.totalKwh / g }),
    a: room.amount,
  };
}

export function encodeShare(data) {
  const params = new URLSearchParams({ v: VERSION });
  for (const [k, v] of Object.entries(data)) params.set(k, String(v));
  return params.toString();
}

/** `base` without its query or fragment, plus the room's bill in the fragment. */
export function shareUrl(base, data) {
  return `${String(base).replace(/[?#].*$/, '')}#${encodeShare(data)}`;
}

/** True when a URL fragment looks like a shared room bill (valid or not). */
export const isShareHash = (hash) => /^#?v=/.test(String(hash ?? ''));

const int = (params, key) => {
  const s = params.get(key);
  return s !== null && /^\d{1,9}$/.test(s) ? Number(s) : NaN;
};

/**
 * The price part of a link. v=2 carries pn/pd (Taipower) or pc (custom). v=1 links, sent before the bill
 * was taken out, carried the bill itself (tb/tk); they still open, but only the price is kept from them.
 */
function readPrice(params, version, mode, kwh, pk) {
  if (version === '1') {
    const [tk, tb, mo, pc] = ['tk', 'tb', 'mo', 'pc'].map((k) => int(params, k));
    if ([tk, tb, mo, pc].some(Number.isNaN) || tk < 1 || (mo !== 1 && mo !== 2) || kwh + pk > tk) return null;
    return mode === 'custom' ? { pc } : { pn: tb, pd: tk };
  }
  if (mode === 'custom') { const pc = int(params, 'pc'); return Number.isNaN(pc) ? null : { pc }; }
  const [pn, pd] = ['pn', 'pd'].map((k) => int(params, k));
  return Number.isNaN(pn) || Number.isNaN(pd) || pd < 1 ? null : { pn, pd };
}

/**
 * Parses a fragment from shareUrl back into a view object for the tenant message and page.
 * Returns {ok:false} for anything malformed or inconsistent (e.g. a hand-edited amount).
 */
export function decodeShare(hash) {
  const params = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
  const bad = { ok: false };
  const version = params.get('v');
  if (version !== '1' && version !== VERSION) return bad;
  const [s, e, pk, rc, a] = ['s', 'e', 'pk', 'rc', 'a'].map((k) => int(params, k));
  const mode = { t: 'taipower', c: 'custom' }[params.get('m')];
  const season = { s: 'summer', n: 'nonSummer' }[params.get('se')];
  const name = (params.get('n') ?? '').trim();
  const periodLabel = (params.get('p') ?? '').trim();
  if ([s, e, pk, rc, a].some(Number.isNaN) || !mode || !season) return bad;
  if (!name || name.length > MAX_TEXT || periodLabel.length > MAX_TEXT) return bad;
  if (e < s || rc < 1) return bad;
  const kwh = e - s;
  const price = readPrice(params, version, mode, kwh, pk);
  if (!price || (mode === 'custom' && price.pc < 1)) return bad;

  // Same weights as computeSplit: effective kWh × rooms = own × rooms + public. Both modes use the
  // largest-remainder split, so the amount is its share floored, or that +1.
  const weight = kwh * rc + pk;
  const [rawNum, rawDen] = mode === 'custom' ? [weight * price.pc, rc * 100] : [price.pn * weight, price.pd * rc];
  const floor = Math.floor(rawNum / rawDen);
  if (a !== floor && a !== floor + 1) return bad;
  const adjustment = a - floor;

  return {
    ok: true,
    periodLabel,
    mode, season,
    publicKwh: pk, publicSource: params.get('pm') === '1' ? 'meter' : 'derived', roomCount: rc,
    priceCents: mode === 'custom' ? price.pc : null,
    price: mode === 'custom' ? { num: price.pc, den: 100 } : { num: price.pn, den: price.pd },
    // Custom links made before `cp` existed were seasonal-only.
    customPricing: mode === 'custom' ? (params.get('cp') === 'f' ? 'flat' : 'seasonal') : null,
    room: { name, prev: s, curr: e, kwh, rawNum, rawDen, amount: a, adjustment },
  };
}

/** "公共用電：75 度（公共電表），3 間平分，每間 25 度" — no other room's readings. */
export function roomPublicLineText(v) {
  const source = v.publicSource === 'meter' ? '（公共電表）' : '';
  return `公共用電：${fmtInt(v.publicKwh)} 度${source}，${fmtInt(v.roomCount)} 間平分，每間 ${publicShareText(v)} 度`;
}

/** "2.2688 元" — 4 decimals, as the Taipower average price is quoted. */
const priceText = (v) => `${fmtRatio(v.price.num, v.price.den, 4)} 元`;

/** "每度電價：2.2688 元（依台電帳單每度平均電價，未加價）" or "每度收費：5 元（房東自訂，全年同價）". */
export function roomPriceLineText(v) {
  if (v.mode !== 'custom') return `每度電價：${priceText(v)}（依台電帳單每度平均電價分攤，未加價）`;
  const kind = v.customPricing === 'seasonal' ? `${v.season === 'summer' ? '夏月' : '非夏月'}價` : '全年同價';
  return `每度收費：${fmtCents(v.priceCents)} 元（房東自訂，${kind}）`;
}

/**
 * "(250 + 25) 度 × 2.2688 元 ≈ 623.91 → $624（尾差 +1）". The amount uses the exact price, so "≈" marks
 * a price that the 4-decimal figure only rounds.
 */
export function roomFormulaText(v) {
  const { room } = v;
  const exact = (v.price.num * 10000) % v.price.den === 0;
  const adj = room.adjustment ? `（尾差 +${room.adjustment}）` : '';
  return `(${fmtInt(room.kwh)} + ${publicShareText(v)}) 度 × ${priceText(v)} ${exact ? '=' : '≈'} `
    + `${fmtRatio(room.rawNum, room.rawDen, 2)} → ${fmtMoney(room.amount)}${adj}`;
}

/** The lines both the per-room LINE message and the tenant page show, after the title. No building bill. */
export const roomDetailLines = (v) => [
  readingsText(v.room),
  roomPublicLineText(v),
  roomPriceLineText(v),
  `計算：${roomFormulaText(v)}`,
];

export const roomTitleText = (v) => `${v.periodLabel ? `${v.periodLabel} ` : ''}電費：${v.room.name}`;

/** Plain text for one tenant: only their room. `link` (optional) is appended for the detail page. */
export function formatRoomMessage(v, { link = '' } = {}) {
  if (!v?.ok) return '';
  const out = [roomTitleText(v), `應繳：${fmtMoney(v.room.amount)}`, ...roomDetailLines(v)];
  if (link) out.push(`明細：${link}`);
  out.push(`※ ${DISCLAIMER}`);
  return out.join('\n');
}

/** Convenience for the landlord page: room `index` of a computeSplit result → view object. */
export const roomView = (r, index, opts) => decodeShare(encodeShare(roomShareData(r, index, opts)));
