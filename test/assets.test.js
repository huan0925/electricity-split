// Cache-busting guard: index.html must load the CSS, app.js and every other module with one shared ?v=.
// Modules import each other as './calc.js'; the import map rewrites those to the versioned URLs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const modules = readdirSync(new URL('../src/', import.meta.url)).filter((f) => f.endsWith('.js') && f !== 'app.js');

test('CSS, app.js and the import map all carry the same ?v= version', () => {
  const versions = new Set([...html.matchAll(/\?v=([\w.-]+)/g)].map((m) => m[1]));
  assert.equal(versions.size, 1, `versions: ${[...versions]}`);
  const [v] = versions;
  assert.match(html, new RegExp(`href="styles\\.css\\?v=${v}"`));
  assert.match(html, new RegExp(`<script type="module" src="src/app\\.js\\?v=${v}"></script>`));
});

test('the import map versions every module in src/, and comes before the module script', () => {
  const map = JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(html)[1]).imports;
  const v = /\?v=([\w.-]+)/.exec(html)[1];
  assert.deepEqual(Object.keys(map).sort(), modules.map((f) => `./src/${f}`).sort());
  for (const f of modules) assert.equal(map[`./src/${f}`], `./src/${f}?v=${v}`);
  assert.ok(html.indexOf('type="importmap"') < html.indexOf('type="module"'));
});
