// Cache-busting guard: each page must load the CSS, its entry script and every other module with one shared ?v=.
// Modules import each other as './calc.js'; the import map rewrites those to the versioned URLs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const PAGES = { 'index.html': 'app.js', 'check.html': 'check.js' };
const entries = Object.values(PAGES);
const modules = readdirSync(new URL('../src/', import.meta.url)).filter((f) => f.endsWith('.js') && !entries.includes(f));
const read = (page) => readFileSync(new URL(`../${page}`, import.meta.url), 'utf8');
const versionsOf = (html) => new Set([...html.matchAll(/\?v=([\w.-]+)/g)].map((m) => m[1]));

for (const [page, entry] of Object.entries(PAGES)) {
  const html = read(page);

  test(`${page}: CSS, ${entry} and the import map all carry the same ?v= version`, () => {
    const versions = versionsOf(html);
    assert.equal(versions.size, 1, `versions: ${[...versions]}`);
    const [v] = versions;
    assert.match(html, new RegExp(`href="styles\\.css\\?v=${v}"`));
    assert.match(html, new RegExp(`<script type="module" src="src/${entry.replace('.', '\\.')}\\?v=${v}"></script>`));
  });

  test(`${page}: the import map versions every non-entry module in src/, and comes before the module script`, () => {
    const map = JSON.parse(/<script type="importmap">([\s\S]*?)<\/script>/.exec(html)[1]).imports;
    const v = /\?v=([\w.-]+)/.exec(html)[1];
    assert.deepEqual(Object.keys(map).sort(), modules.map((f) => `./src/${f}`).sort());
    for (const f of modules) assert.equal(map[`./src/${f}`], `./src/${f}?v=${v}`);
    assert.ok(html.indexOf('type="importmap"') < html.indexOf('type="module"'));
  });
}

test('both pages share one version, so a deploy busts the cache everywhere', () => {
  assert.deepEqual([...versionsOf(read('index.html'))], [...versionsOf(read('check.html'))]);
});
