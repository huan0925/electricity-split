// Cache-busting: `npm run bump` gives every ?v= in index.html and check.html one new version (default: today + time),
// so browsers fetch the new CSS and every ES module instead of a cached copy. Run before each deploy.
import { readFileSync, writeFileSync } from 'node:fs';

const version = process.argv[2] || new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13);
for (const page of ['index.html', 'check.html']) {
  const file = new URL(`../${page}`, import.meta.url);
  writeFileSync(file, readFileSync(file, 'utf8').replace(/\?v=[\w.-]+/g, `?v=${version}`));
}
console.log(`asset version → ${version}`);
