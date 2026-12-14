// Arlo: emoji make the UI look machine-made, and the selected choice card must not get an orange outline box.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// Pictographs, dingbats (✔ ✕ ✏ ⚡ ⚠ …), the emoji variation selector and the check marks used as icons.
const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{2713}\u{2714}\u{2715}\u{2716}]/u;
const shipped = ['index.html', 'check.html', 'styles.css', ...readdirSync(new URL('../src/', import.meta.url)).map((f) => `src/${f}`)];

for (const file of shipped) {
  test(`${file} contains no emoji or dingbat icons`, () => {
    const text = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    const line = text.split('\n').findIndex((l) => EMOJI.test(l));
    assert.equal(line, -1, `${file}:${line + 1}: ${text.split('\n')[line]}`);
  });
}

test('radio choices never get an outline; the selected card is marked by border and fill only', () => {
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^}]*)\}/g)].map(([, sel, body]) => [sel.trim(), body]);
  const outlined = rules.filter(([sel, body]) => /outline:(?!\s*none)/.test(body)).map(([sel]) => sel);
  for (const sel of outlined) {
    assert.doesNotMatch(sel, /\.choice/, `outline on choice card: ${sel}`);
    for (const part of sel.split(',')) {
      if (/^input(:focus|$)/.test(part.trim())) assert.match(part, /:not\(\[type="radio"\]\)/, `radio outlined by: ${part}`);
    }
  }
  assert.match(css, /\.choice input:focus\s*\{\s*outline:\s*none;/);
});

test('no orange focus outline anywhere: focus rings are teal (Arlo)', () => {
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /outline:[^;}]*(--amber|#F5B041|#E8912F|#C2410C)/i);
});
