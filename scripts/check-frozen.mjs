// Verifies every file under packages/fixtures against packages/fixtures/FROZEN.
// `--write` regenerates FROZEN; only run it when deliberately freezing (see docs/poc-plan.md S0).
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../packages/fixtures/', import.meta.url).pathname;
const manifest = join(root, 'FROZEN');
const unfrozen = new Set(['FROZEN', 'README.md']);

const files = readdirSync(root, { recursive: true })
  .filter((p) => !unfrozen.has(p) && statSync(join(root, p)).isFile())
  .sort();
const hash = (p) => createHash('sha256').update(readFileSync(join(root, p))).digest('hex');

if (process.argv.includes('--write')) {
  writeFileSync(manifest, files.map((p) => `${hash(p)}  ${p}\n`).join(''));
  console.log(`froze ${files.length} files`);
  process.exit(0);
}

const expected = new Map(
  readFileSync(manifest, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => [line.slice(66), line.slice(0, 64)]),
);
const problems = [];
for (const p of files) {
  if (!expected.has(p)) problems.push(`not frozen: ${p}`);
  else if (expected.get(p) !== hash(p)) problems.push(`changed: ${p}`);
}
for (const p of expected.keys()) if (!files.includes(p)) problems.push(`missing: ${p}`);

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`ok: ${files.length} frozen files match`);
