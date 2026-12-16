// Applies each style's tracked patch (D3, D16) to the vendored CSL and precompiles style and locale to
// citeproc's JSON form, since workers have no DOMParser. The output is git-ignored; `pnpm check`,
// `pnpm build` and every vitest run regenerate it.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cite = new URL('../packages/core/src/cite/', import.meta.url).pathname;
const CSL = createRequire(join(cite, '../../package.json'))('citeproc');

const files = [
  ['mla-9', 'modern-language-association.csl', 'mla9.patch'],
  ['chicago-17-notes', 'chicago-notes-bibliography-17th-edition.csl', 'chicago17.patch'],
  ['apa-7', 'apa.csl'],
  ['en-US', 'locales-en-US.xml'],
];

const tmp = mkdtempSync(join(tmpdir(), 'quotato-styles-'));
try {
  mkdirSync(join(cite, 'gen'), { recursive: true });
  for (const [name, file, patch] of files) {
    let xml = join(cite, 'styles', file);
    if (patch) {
      const out = join(tmp, file);
      // -F0: a hunk that no longer applies exactly fails the build instead of landing somewhere else.
      execFileSync('patch', ['-s', '-F0', '-o', out, '-r', join(tmp, `${file}.rej`), xml, join(cite, 'styles', patch)]);
      xml = out;
    }
    writeFileSync(join(cite, 'gen', `${name}.json`), JSON.stringify(CSL.parseXml(readFileSync(xml, 'utf8'))));
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
