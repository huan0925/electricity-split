// Per-room sharing: one room's bill as a LINE message and as a link that carries the bill in the URL
// fragment (after #), so a tenant sees only their own bill and nothing is stored or sent to a server.
import { MAX_ROOMS } from './calc.js';
import {
  fmtInt, fmtMoney, publicShareText, roomFormulaText, readingsText,
  billLineText, avgLineText, priceLineText, complianceText, DISCLAIMER,
} from './message.js';

const VERSION = '1';
const MAX_TEXT = 40;

/** The integers one room's bill needs; everything else (kWh, formula, cap check) is recomputed from them. */
export function roomShareData(r, index, { periodLabel = '' } = {}) {
  const room = r.rooms[index];
  return {
    p: String(periodLabel ?? '').trim().slice(0, MAX_TEXT),
    n: room.name.slice(0, MAX_TEXT),
    s: room.prev, e: room.curr,
    pk: r.publicKwh, pm: r.publicSource === 'meter' ? 1 : 0,
    rc: r.roomCount, tk: r.totalKwh,
    tb: r.reference.total, est: r.reference.source === 'estimated' ? 1 : 0,
    mo: r.months, se: r.season === 'summer' ? 's' : 'n',
    m: r.mode === 'custom' ? 'c' : 't', pc: r.mode === 'custom' ? r.priceCents : 0,
    cp: r.customPricing === 'seasonal' ? 's' : 'f',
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
 * Parses a fragment from shareUrl back into a view object the message helpers accept.
 * Returns {ok:false} for anything malformed or inconsistent (e.g. a hand-edited amount).
 */
export function decodeShare(hash) {
  const params = new URLSearchParams(String(hash ?? '').replace(/^#/, ''));
  const bad = { ok: false };
  if (params.get('v') !== VERSION) return bad;
  const [s, e, pk, rc, tk, tb, a, mo, pc] = ['s', 'e', 'pk', 'rc', 'tk', 'tb', 'a', 'mo', 'pc'].map((k) => int(params, k));
  const mode = { t: 'taipower', c: 'custom' }[params.get('m')];
  const season = { s: 'summer', n: 'nonSummer' }[params.get('se')];
  const name = (params.get('n') ?? '').trim();
  const periodLabel = (params.get('p') ?? '').trim();
  if ([s, e, pk, rc, tk, tb, a, mo, pc].some(Number.isNaN) || !mode || !season) return bad;
  if (!name || name.length > MAX_TEXT || periodLabel.length > MAX_TEXT) return bad;
  if (e < s || rc < 1 || rc > MAX_ROOMS || tk < 1 || (mo !== 1 && mo !== 2)) return bad;
  const kwh = e - s;
  if (kwh + pk > tk) return bad;
  if (mode === 'custom' && pc < 1) return bad;

  // Same weights as computeSplit: effective kWh × rooms = own × rooms + public. Both modes use the
  // largest-remainder split, so the amount is its share floored, or that +1.
  const weight = kwh * rc + pk;
  const [rawNum, rawDen] = mode === 'custom' ? [weight * pc, rc * 100] : [tb * weight, tk * rc];
  const floor = Math.floor(rawNum / rawDen);
  if (a !== floor && a !== floor + 1) return bad;
  const adjustment = a - floor;

  const excessNum = mode === 'custom' ? pc * tk - tb * 100 : 0;
  return {
    ok: true,
    periodLabel,
    mode, season, months: mo,
    totalKwh: tk, publicKwh: pk, publicSource: params.get('pm') === '1' ? 'meter' : 'derived', roomCount: rc,
    reference: { total: tb, source: params.get('est') === '1' ? 'estimated' : 'bill' },
    priceCents: mode === 'custom' ? pc : null,
    // Links made before `cp` existed always showed the season, as seasonal pricing does.
    customPricing: mode === 'custom' ? (params.get('cp') === 'f' ? 'flat' : 'seasonal') : null,
    cap: { num: tb, den: tk, maxLegalCents: Math.floor((tb * 100) / tk) },
    compliance: mode === 'custom'
      ? { overcharge: excessNum > 0, excessNum: Math.max(excessNum, 0), excessDen: 100 * tk }
      : null,
    room: { name, prev: s, curr: e, kwh, rawNum, rawDen, amount: a, adjustment },
  };
}

/** "公共用電：75 度（公共電表），3 間平分，每間 25 度" — no other room's readings. */
export function roomPublicLineText(v) {
  const source = v.publicSource === 'meter' ? '（公共電表）' : '';
  return `公共用電：${fmtInt(v.publicKwh)} 度${source}，${fmtInt(v.roomCount)} 間平分，每間 ${publicShareText(v)} 度`;
}

/** The lines both the per-room LINE message and the tenant page show, after the title. */
export function roomDetailLines(v) {
  const lines = [
    readingsText(v.room),
    roomPublicLineText(v),
    `計算：${roomFormulaText(v, v.room)}`,
    billLineText(v),
    avgLineText(v),
  ];
  if (v.mode === 'custom') {
    lines.push(priceLineText(v));
    lines.push(complianceText(v, { withTotal: false }));
  } else {
    lines.push('收費方式：依台電帳單每度平均電價分攤，未加價。');
  }
  return lines;
}

export const roomTitleText = (v) => `⚡ ${v.periodLabel ? `${v.periodLabel} ` : ''}電費：${v.room.name}`;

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
