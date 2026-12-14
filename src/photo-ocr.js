// Photo recognition (roadmap 5): photograph a sub-meter or the Taipower bill, a Cloudflare Worker reads it
// with Gemini, and the landlord confirms the numbers before anything is written into the form.
// Off until index.html carries both <meta name="ocr-worker"> and <meta name="turnstile-sitekey">: with
// either empty, ocrReady() is false and the page shows no photo buttons and makes no request.
// The photo is redrawn on a canvas (EXIF, GPS included, is dropped) and shrunk to about 300KB here;
// the Worker holds the Gemini key and sees only the shrunk JPEG.
import { h, s } from './dom.js';

export const PRIVACY_NOTE = '照片會上傳辨識、不儲存；使用免費版服務，Google 可能用於改善產品。';
export const BILL_NOTE = '電費單上有姓名、地址，介意的話請改用手動輸入。';
const TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const TARGET_BYTES = 300_000;
const MAX_BYTES = 1_000_000;

/** Worker URL and Turnstile site key from index.html's meta tags (both public values). */
export function ocrConfig(doc = document) {
  const meta = (name) => doc.querySelector(`meta[name="${name}"]`)?.getAttribute('content')?.trim() ?? '';
  return { workerUrl: meta('ocr-worker').replace(/\/+$/, ''), siteKey: meta('turnstile-sitekey') };
}

export const ocrReady = (cfg = ocrConfig()) =>
  /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$)/.test(cfg.workerUrl) && cfg.siteKey !== '';

/** Canvas size that keeps the aspect ratio with the long edge at most `maxEdge`. */
export function fitSize(width, height, maxEdge) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Redraw as JPEG (drops EXIF), stepping size and quality down until it is about 300KB. */
export async function shrinkPhoto(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const canvas = document.createElement('canvas');
  let blob = null;
  for (const [edge, quality] of [[1600, 0.82], [1600, 0.7], [1280, 0.7], [1024, 0.65], [800, 0.6]]) {
    Object.assign(canvas, fitSize(bitmap.width, bitmap.height, edge));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', quality));
    if (blob && blob.size <= TARGET_BYTES) break;
  }
  bitmap.close?.();
  if (!blob || blob.size > MAX_BYTES) throw new Error('shrink');
  return blob;
}

/** Posts the photo; always resolves to { ok: true, data } or { ok: false, message } (zh-TW, ready to show). */
export async function recognise({ workerUrl, mode, blob, token, fetchImpl = fetch }) {
  const body = new FormData();
  body.append('mode', mode);
  body.append('image', blob, 'photo.jpg');
  body.append('token', token);
  try {
    const res = await fetchImpl(`${workerUrl}/ocr`, { method: 'POST', body });
    const answer = await res.json().catch(() => null);
    if (res.ok && answer?.ok && answer.data) return { ok: true, data: answer.data };
    return { ok: false, message: answer?.message || '辨識失敗，請手動輸入' };
  } catch {
    return { ok: false, message: '連不上辨識服務，請確認網路或手動輸入' };
  }
}

const nonNeg = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isoDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Meter read → whole kWh for 本期讀數 (the form takes integers), plus a warning to show if it looks wrong. */
export function meterProposal(data, prev) {
  if (!nonNeg(data?.reading)) return null;
  const value = Math.floor(data.reading);
  const warn = Number.isInteger(prev) && value < prev
    ? `讀到的 ${value} 比上期讀數 ${prev} 還小，請對照照片確認。`
    : '';
  return { value, warn, note: value !== data.reading ? `照片讀到 ${data.reading}，小數已捨去。` : '' };
}

/** Bill read → the step-2 fields it can fill; unreadable fields stay empty for manual entry. */
export function billProposal(data) {
  const out = {
    totalKwh: nonNeg(data?.totalKwh) ? Math.round(data.totalKwh) : null,
    billAmount: nonNeg(data?.amount) ? Math.round(data.amount) : null,
    periodStart: isoDate(data?.periodStart) ? data.periodStart : null,
    periodEnd: isoDate(data?.periodEnd) ? data.periodEnd : null,
  };
  return Object.values(out).some((v) => v !== null) ? out : null;
}

let turnstileLoad = null;
function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  turnstileLoad ??= new Promise((resolve, reject) => {
    const script = h('script', { src: TURNSTILE_SRC, async: true });
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile')));
    script.onerror = () => { turnstileLoad = null; script.remove(); reject(new Error('turnstile')); };
    document.head.append(script);
  });
  return turnstileLoad;
}

/** A fresh single-use token; Turnstile shows a challenge in `host` only if it needs the user. */
async function turnstileToken(host, siteKey) {
  const ts = await loadTurnstile();
  host.replaceChildren();
  return new Promise((resolve, reject) => {
    ts.render(host, {
      sitekey: siteKey,
      appearance: 'interaction-only',
      callback: resolve,
      'error-callback': () => reject(new Error('turnstile')),
      'expired-callback': () => reject(new Error('turnstile')),
    });
  });
}

const cameraIcon = () => s('svg', { class: 'icon', viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' },
  s('path', { d: 'M4 8h3l2-3h6l2 3h3v11H4Z' }), s('circle', { cx: 12, cy: 13, r: 3.5 }));

const COPY = {
  meter: {
    button: '拍照讀數',
    title: '拍照讀取電表',
    ask: '拍一張清楚的電表照片，讓度數那一排數字在畫面中間。',
    fields: [['value', '本期讀數']],
  },
  bill: {
    button: '拍台電帳單自動填',
    title: '拍照讀取台電帳單',
    ask: '拍下帳單上「計費期間」「計費度數」「應繳總金額」那一區。',
    fields: [['totalKwh', '帳單總度數'], ['billAmount', '帳單金額 NT$'], ['periodStart', '開始日'], ['periodEnd', '結束日']],
  },
};

/**
 * A button that runs the whole flow: consent → pick/take photo → shrink → Turnstile → Worker → confirm.
 * `apply(values)` gets only what the landlord confirmed, as the strings they left in the boxes: meter
 * { value }, bill { totalKwh?, billAmount?, periodStart?, periodEnd? }; emptied boxes are left out. `prev()` (meter only) returns the room's 上期讀數 for a sanity warning.
 * Returns null when OCR is not configured, so callers can append the result unconditionally.
 */
export function photoButton(mode, { apply, prev = () => null, cfg = ocrConfig() }) {
  if (!ocrReady(cfg)) return null;
  const c = COPY[mode];
  return h('button', { type: 'button', class: `secondary photo-btn photo-${mode}`, onclick: () => openSheet(mode, c, cfg, apply, prev) },
    cameraIcon(), c.button);
}

function openSheet(mode, c, cfg, apply, prev) {
  const opener = document.activeElement;
  const body = h('div', { class: 'ocr-body' });
  const titleId = `ocr-title-${mode}`;
  const sheet = h('div', { class: 'ocr-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
    h('div', { class: 'ocr-box' }, h('h3', { id: titleId }, c.title), body));
  let thumbUrl = null;
  const close = () => {
    if (thumbUrl) URL.revokeObjectURL(thumbUrl);
    sheet.remove();
    opener?.focus?.({ preventScroll: true });
  };
  sheet.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  sheet.addEventListener('click', (e) => { if (e.target === sheet) close(); });
  const show = (...nodes) => {
    body.replaceChildren(...nodes);
    body.querySelector('input, button')?.focus({ preventScroll: true });
  };

  const picker = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'visually-hidden', tabindex: '-1', 'aria-hidden': 'true' });
  picker.addEventListener('change', () => { if (picker.files?.[0]) run(picker.files[0]); });

  const consent = () => show(
    h('p', {}, c.ask),
    h('p', { class: 'ocr-privacy' }, PRIVACY_NOTE, mode === 'bill' ? ` ${BILL_NOTE}` : ''),
    h('div', { class: 'ocr-actions' },
      h('button', { type: 'button', class: 'primary', onclick: () => picker.click() }, '同意，拍照或選照片'),
      h('button', { type: 'button', class: 'secondary', onclick: close }, '不用，手動輸入')),
    picker,
  );

  const failed = (message) => show(
    h('p', { class: 'warn-text', role: 'alert' }, message),
    h('div', { class: 'ocr-actions' },
      h('button', { type: 'button', class: 'primary', onclick: () => { picker.value = ''; picker.click(); } }, '重拍'),
      h('button', { type: 'button', class: 'secondary', onclick: close }, '改手動輸入')),
    picker,
  );

  async function run(file) {
    const challenge = h('div', { class: 'ocr-challenge' });
    show(h('p', { role: 'status' }, '辨識中，約需幾秒…'), challenge);
    let blob;
    try {
      blob = await shrinkPhoto(file);
    } catch {
      return failed('這張照片讀不進來，請換一張 JPEG 或 PNG 照片，或手動輸入。');
    }
    let token;
    try {
      token = await turnstileToken(challenge, cfg.siteKey);
    } catch {
      return failed('人機驗證沒有完成，請重試或手動輸入。');
    }
    const res = await recognise({ workerUrl: cfg.workerUrl, mode, blob, token });
    if (!res.ok) return failed(res.message);
    const proposal = mode === 'meter' ? meterProposal(res.data, prev()) : billProposal(res.data);
    if (!proposal) return failed('看不清楚照片上的數字，請重拍或手動輸入。');
    if (thumbUrl) URL.revokeObjectURL(thumbUrl);
    thumbUrl = URL.createObjectURL(blob);
    confirmStep(proposal);
  }

  function confirmStep(proposal) {
    const inputs = {};
    const rows = c.fields.map(([key, label]) => {
      const date = key.startsWith('period');
      inputs[key] = h('input', { type: date ? 'date' : 'text', inputmode: date ? null : 'numeric', value: proposal[key] ?? '' });
      return h('label', {}, label, inputs[key]);
    });
    show(
      h('p', {}, '請對照照片確認，數字正確才按「填入」。讀不到的欄位留白，請自己填。'),
      h('img', { class: 'ocr-thumb', src: thumbUrl, alt: '剛剛上傳的照片' }),
      h('div', { class: 'ocr-fields' }, rows),
      proposal.warn ? h('p', { class: 'warn-text', role: 'alert' }, proposal.warn) : null,
      proposal.note ? h('p', { class: 'hint' }, proposal.note) : null,
      h('div', { class: 'ocr-actions' },
        h('button', { type: 'button', class: 'primary', onclick: () => {
          const values = {};
          for (const [key] of c.fields) {
            const v = inputs[key].value.trim();
            if (v !== '') values[key] = key.startsWith('period') ? v : v.replace(/,/g, '');
          }
          close();
          apply(values);
        } }, '填入'),
        h('button', { type: 'button', class: 'secondary', onclick: close }, '取消')),
    );
  }

  document.body.append(sheet);
  consent();
}
