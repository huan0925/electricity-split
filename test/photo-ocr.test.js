// Photo recognition on the page (src/photo-ocr.js + app.js hooks), with OCR switched on via the meta tags.
// Camera, canvas, Turnstile and the Worker are stubbed; the real index.html and app.js run in jsdom.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  .replace('<meta name="ocr-worker" content="">', '<meta name="ocr-worker" content="https://ocr.example.workers.dev/">')
  .replace('<meta name="turnstile-sitekey" content="">', '<meta name="turnstile-sitekey" content="1x00000000000000000000AA">');
const dom = new JSDOM(html, { url: 'https://huan0925.github.io/electricity-split/' });
const { window } = dom;
for (const k of ['document', 'FormData', 'Node', 'location', 'Blob', 'File']) globalThis[k] = window[k];
globalThis.window = window;
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true });

// Camera/canvas stubs: any picked file "decodes" to 4000x3000 and re-encodes to a 120KB JPEG.
globalThis.createImageBitmap = async () => ({ width: 4000, height: 3000, close() {} });
window.HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {} });
const drawn = [];
window.HTMLCanvasElement.prototype.toBlob = function (done, type, quality) {
  drawn.push({ w: this.width, h: this.height, type, quality });
  done(new window.Blob([new Uint8Array(120_000)], { type }));
};
window.URL.createObjectURL = () => 'blob:thumb';
window.URL.revokeObjectURL = () => {};
globalThis.URL.createObjectURL = window.URL.createObjectURL;
globalThis.URL.revokeObjectURL = window.URL.revokeObjectURL;
let tokens = 0;
window.turnstile = { render: (host, opts) => { tokens += 1; opts.callback(`token-${tokens}`); return 'w'; } };

let reply = { ok: true, mode: 'meter', data: { reading: 1234.7 } };
let replyStatus = 200;
const posts = [];
globalThis.fetch = async (url, init) => {
  posts.push({ url, fields: Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : `<${v.type} ${v.size}>`])) });
  return new Response(JSON.stringify(reply), { status: replyStatus });
};

const { ocrConfig, ocrReady, fitSize, meterProposal, billProposal, recognise, PRIVACY_NOTE, BILL_NOTE } = await import('../src/photo-ocr.js');
await import('../src/app.js');
const doc = window.document;
const $ = (sel) => doc.querySelector(sel);
const tick = () => new Promise((r) => setTimeout(r, 0));

function choose(name, value) {
  const el = doc.querySelector(`input[name="${name}"][value="${value}"]`);
  el.checked = true;
  el.dispatchEvent(new window.Event('change', { bubbles: true }));
}
function type(el, value) {
  el.value = value;
  el.dispatchEvent(new window.Event('input', { bubbles: true }));
}
const button = (text) => [...doc.querySelectorAll('.ocr-sheet button')].find((b) => b.textContent === text);
async function pickPhoto() {
  const picker = $('.ocr-sheet input[type="file"]');
  Object.defineProperty(picker, 'files', { value: [new window.File([new Uint8Array(3_000_000)], 'IMG_0001.HEIC', { type: 'image/heic' })], configurable: true });
  picker.dispatchEvent(new window.Event('change'));
  for (let i = 0; i < 10; i++) await tick();
}

// --- pure helpers ---

test('config: on only with an https (or localhost) Worker URL and a site key', () => {
  assert.ok(ocrReady({ workerUrl: 'https://x.workers.dev', siteKey: 'k' }));
  assert.ok(ocrReady({ workerUrl: 'http://localhost:8787', siteKey: 'k' }));
  assert.ok(!ocrReady({ workerUrl: '', siteKey: 'k' }));
  assert.ok(!ocrReady({ workerUrl: 'https://x.workers.dev', siteKey: '' }));
  assert.ok(!ocrReady({ workerUrl: 'http://evil.example', siteKey: 'k' }));
  assert.deepEqual(ocrConfig(doc), { workerUrl: 'https://ocr.example.workers.dev', siteKey: '1x00000000000000000000AA' });
});

test('fitSize keeps the aspect ratio and never upscales', () => {
  assert.deepEqual(fitSize(4000, 3000, 1600), { width: 1600, height: 1200 });
  assert.deepEqual(fitSize(3000, 4000, 1600), { width: 1200, height: 1600 });
  assert.deepEqual(fitSize(800, 600, 1600), { width: 800, height: 600 });
});

test('meterProposal floors to whole kWh and warns when below last reading', () => {
  assert.deepEqual(meterProposal({ reading: 1234.7 }, 1000), { value: 1234, warn: '', note: '照片讀到 1234.7，小數已捨去。' });
  assert.match(meterProposal({ reading: 900 }, 1000).warn, /比上期讀數 1000 還小/);
  assert.equal(meterProposal({ reading: -1 }, null), null);
  assert.equal(meterProposal({ reading: '12' }, null), null);
});

test('billProposal keeps only valid fields, null when nothing usable', () => {
  assert.deepEqual(billProposal({ totalKwh: 812, amount: 3456, periodStart: '2026-10-15', periodEnd: 'x' }),
    { totalKwh: 812, billAmount: 3456, periodStart: '2026-10-15', periodEnd: null });
  assert.equal(billProposal({ totalKwh: null, amount: -5, periodStart: null, periodEnd: null }), null);
});

test('recognise posts only mode, image and token; Worker errors and network errors become messages', async () => {
  const sent = [];
  const fake = (body, status = 200) => async (url, init) => { sent.push([url, [...init.body.keys()]]); return new Response(JSON.stringify(body), { status }); };
  const blob = new window.Blob([new Uint8Array(10)], { type: 'image/jpeg' });
  const ok = await recognise({ workerUrl: 'https://w', mode: 'meter', blob, token: 't', fetchImpl: fake({ ok: true, data: { reading: 5 } }) });
  assert.deepEqual(ok, { ok: true, data: { reading: 5 } });
  assert.deepEqual(sent[0], ['https://w/ocr', ['mode', 'image', 'token']]);
  const cap = await recognise({ workerUrl: 'https://w', mode: 'meter', blob, token: 't',
    fetchImpl: fake({ ok: false, error: 'daily_cap', message: '今日辨識額度已滿，請手動輸入' }, 503) });
  assert.deepEqual(cap, { ok: false, message: '今日辨識額度已滿，請手動輸入' });
  const down = await recognise({ workerUrl: 'https://w', mode: 'meter', blob, token: 't', fetchImpl: async () => { throw new Error('offline'); } });
  assert.equal(down.ok, false);
});

// --- page flow ---

test('with OCR on: a photo button per room and one in step 2; privacy text changes', () => {
  choose('mode', 'taipower');
  assert.equal(doc.querySelectorAll('#rooms .room .photo-meter').length, 3);
  assert.equal($('#billPhoto').hidden, false);
  assert.equal(doc.querySelectorAll('#billPhoto .photo-bill').length, 1);
  assert.equal($('#noUpload').textContent, '資料不上傳（拍照辨識除外）');
  assert.ok($('#privacyNote').textContent.includes(PRIVACY_NOTE));
  assert.equal(doc.querySelectorAll('script[src*="turnstile"]').length, 0, 'Turnstile loads only on first use');
});

test('meter: consent first, then shrink + upload, and nothing is filled until 填入', async () => {
  const row = doc.querySelectorAll('#rooms .room')[0];
  type(row.querySelector('[data-f="prev"]'), '1000');
  row.querySelector('.photo-meter').click();
  const sheet = $('.ocr-sheet');
  assert.ok(sheet, 'sheet opens');
  assert.ok(sheet.textContent.includes(PRIVACY_NOTE), 'privacy note shown before any upload');
  assert.ok(!sheet.textContent.includes(BILL_NOTE));
  assert.equal(posts.length, 0);

  await pickPhoto();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, 'https://ocr.example.workers.dev/ocr');
  assert.deepEqual(Object.keys(posts[0].fields), ['mode', 'image', 'token']);
  assert.equal(posts[0].fields.mode, 'meter');
  assert.equal(posts[0].fields.image, '<image/jpeg 120000>', 're-encoded JPEG, not the 3MB HEIC original');
  assert.equal(posts[0].fields.token, 'token-1');
  assert.deepEqual(drawn.at(-1), { w: 1600, h: 1200, type: 'image/jpeg', quality: 0.82 });

  const box = $('.ocr-fields input');
  assert.equal(box.value, '1234');
  assert.match(sheet.textContent, /小數已捨去/);
  assert.equal(row.querySelector('[data-f="curr"]').value, '', 'not written before confirmation');

  box.value = '1235'; // the landlord corrects the read
  button('填入').click();
  assert.equal($('.ocr-sheet'), null);
  assert.equal(row.querySelector('[data-f="curr"]').value, '1235');
  assert.match(row.querySelector('.kwh').textContent, /235/);
});

test('meter: 取消 leaves the form untouched', async () => {
  const row = doc.querySelectorAll('#rooms .room')[1];
  row.querySelector('.photo-meter').click();
  await pickPhoto();
  button('取消').click();
  assert.equal(row.querySelector('[data-f="curr"]').value, '');
});

test('Worker refusal (quota full) shows its message and offers manual entry', async () => {
  reply = { ok: false, error: 'daily_cap', message: '今日辨識額度已滿，請手動輸入' };
  replyStatus = 503;
  const row = doc.querySelectorAll('#rooms .room')[2];
  row.querySelector('.photo-meter').click();
  await pickPhoto();
  assert.match($('.ocr-sheet [role="alert"]').textContent, /今日辨識額度已滿，請手動輸入/);
  button('改手動輸入').click();
  assert.equal($('.ocr-sheet'), null);
  assert.equal(row.querySelector('[data-f="curr"]').value, '');
  replyStatus = 200;
});

test('bill: name/address warning, confirmed values fill dates, kWh and amount as typed values', async () => {
  reply = { ok: true, mode: 'bill', data: { totalKwh: 812, amount: 3456, periodStart: '2026-10-15', periodEnd: '2026-12-13' } };
  $('#billPhoto .photo-bill').click();
  assert.ok($('.ocr-sheet').textContent.includes(BILL_NOTE));
  await pickPhoto();
  assert.equal(posts.at(-1).fields.mode, 'bill');
  const values = [...doc.querySelectorAll('.ocr-fields input')].map((i) => i.value);
  assert.deepEqual(values, ['812', '3456', '2026-10-15', '2026-12-13']);
  assert.equal(doc.forms.form.elements.totalKwh.value, '');
  button('填入').click();
  const f = doc.forms.form.elements;
  assert.equal(f.totalKwh.value, '812');
  assert.equal(f.billAmount.value, '3456');
  assert.equal(f.totalKwh.dataset.manual, '1');
  assert.equal(f.billAmount.dataset.manual, '1');
  assert.equal(f.periodStart.value, '2026-10-15');
  assert.equal(f.periodEnd.value, '2026-12-13');
  assert.equal(f.months.value, '2', 'dates set 雙月');
});

test('each recognition uses a fresh Turnstile token', () => {
  const used = posts.map((p) => p.fields.token);
  assert.equal(new Set(used).size, used.length);
});
