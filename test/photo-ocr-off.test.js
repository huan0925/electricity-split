// With the meta tags empty (the shipped state until Arlo provides the Worker URL and Turnstile site key),
// the page must look and behave exactly as before: no photo buttons, no third-party script, same privacy text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const dom = new JSDOM(html, { url: 'https://huan0925.github.io/electricity-split/' });
const { window } = dom;
for (const k of ['document', 'FormData', 'Node', 'location']) globalThis[k] = window[k];
globalThis.window = window;
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true });
await import('../src/app.js');
const doc = window.document;

test('shipped index.html leaves OCR off', () => {
  assert.match(html, /<meta name="ocr-worker" content="">/);
  assert.match(html, /<meta name="turnstile-sitekey" content="">/);
});

test('OCR off: no photo buttons, no Turnstile script, privacy promise unchanged', () => {
  assert.equal(doc.querySelectorAll('.photo-btn').length, 0);
  assert.equal(doc.getElementById('billPhoto').hidden, true);
  assert.equal(doc.querySelectorAll('script[src*="turnstile"]').length, 0);
  assert.equal(doc.getElementById('noUpload').textContent, '資料不上傳');
  assert.equal(doc.getElementById('privacyNote').textContent, '資料只在你的瀏覽器中計算，不會上傳。');
});
