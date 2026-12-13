// Cache-busting: `npm run bump` gives every ?v= in index.html one new version (default: today + time),
// so browsers fetch the new CSS and every ES module instead of a cached copy. Run before each deploy.
import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('../index.html', import.meta.url);
const version = process.argv[2] || new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13);
const html = readFileSync(file, 'utf8');
const next = html.replace(/\?v=[\w.-]+/g, `?v=${version}`);
writeFileSync(file, next);
console.log(`asset version → ${version}`);
