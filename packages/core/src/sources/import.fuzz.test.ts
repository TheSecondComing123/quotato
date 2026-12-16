import fc from 'fast-check';
import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { addUnlessKnown } from '../model/dedup';
import { validateSource } from '../model/gen/validate.js';
import { createProject, listSources } from '../model/ydoc';
import { readImport } from './import';
import { sanitize } from './sanitize';

// Plan V10: fuzzing for RIS and BibTeX import.
const runs = (numRuns: number) => ({ numRuns });

// ---- what an import must hold, whatever the file

const ALLOWED_TAG =
  /<\/?(?:i|b|sup|sub)>|<span class="(?:nocase|nodecor)">|<span style="font-variant:small-caps;">|<\/span>/g;
// R4, from the allowlist and not from sanitize(): after the markup citeproc keeps is removed, no bracket and no
// ampersand but the three entities is left.
const strayMarkup = (s: string) => {
  const rest = s.replace(ALLOWED_TAG, '');
  return /[<>]/.test(rest) || /&(?!amp;|lt;|gt;)/.test(rest);
};
const strings = (v: unknown): string[] =>
  typeof v === 'string'
    ? [v]
    : Array.isArray(v)
      ? v.flatMap(strings)
      : v && typeof v === 'object'
        ? Object.values(v).flatMap(strings)
        : [];

// An import is its own error, or items that the app can store: they pass the source schema as the project
// holds them, carry only allowed markup, and survive a JSON round trip (no function, undefined or NaN inside).
function accepted(text: string) {
  const r = readImport(text);
  if (!r.ok) {
    expect(r.error.code).toBe('R003');
    expect(typeof r.error.detail).toBe('string');
    return r;
  }
  const doc = new Y.Doc();
  createProject(doc, { id: 'p', title: 'T', style: 'mla-9' });
  for (const item of r.value) {
    expect(typeof item.csl.type).toBe('string');
    expect(JSON.parse(JSON.stringify(item.csl))).toEqual(item.csl);
    for (const s of strings(item.csl)) {
      expect(strayMarkup(s), s).toBe(false);
      expect(sanitize(s), s).toBe(s);
    }
    for (const key of Object.keys(item.provenance)) expect(item.csl).toHaveProperty(key);
    addUnlessKnown(doc, item.csl, item.provenance);
  }
  for (const s of listSources(doc)) expect(validateSource(s), JSON.stringify(validateSource.errors)).toBe(true);
  return r;
}

// ---- arbitrary text

// What the parsers and sanitize() read as syntax, and what a file picks up on its way to us.
const TOKENS = [
  'TY  - ', 'ER  - ', 'TI  - ', 'AU  - ', 'PY  - ', 'DA  - ', 'C1  - ', 'JOUR', 'BOOK', 'CHAP', '  - ',
  '@', '@book{', '@article(', '@string{', '@comment{', '@preamble{', 'title', 'author', 'year', 'month',
  '{', '}', '(', ')', ',', '=', '#', '"', '\\', '%', '$', ' and ', 'k', '2020', 'Full publication date: ',
  '<i>', '</i>', '<b>', '<script>', '</span>', '<span class="nocase">', '<math>', '</math>', '<', '>',
  '&', '&amp;', '&constructor;', '&#60;', '&#x3c;', '\\"o', "\\'e", '\\&', '\\textit{', '\\url{',
  '[', ']', ':', 'null', 'true', 'constructor', '__proto__', 'toString',
  'Ã©', 'Ã', 'â€™', '\ufffd', '\u00ff\u00fe', 'T\u0000Y\u0000', '\ufeffTY  - ', '\udc00\ud800',
  '\n', '\r\n', '\r', '\u2028', '\u0085', '\ufeff', '\u0000', ' ', '\t', '  ', 'é', 'e\u0301', '😀', '\ud800',
]; // biome-ignore format: a token table

const soup = fc
  .array(
    fc.oneof(
      { weight: 5, arbitrary: fc.constantFrom(...TOKENS) },
      { weight: 1, arbitrary: fc.string({ maxLength: 6 }) },
    ),
    {
      maxLength: 80,
    },
  )
  .map((a) => a.join(''));
const anyText = fc.oneof(
  soup,
  fc.string({ unit: 'binary', maxLength: 300 }),
  fc.string({ unit: 'grapheme', maxLength: 300 }),
);

it('arbitrary text, with a RIS or BibTeX start or without, is an error or items the app can store', () => {
  fc.assert(
    fc.property(
      fc.oneof(
        anyText,
        anyText.map((t) => `TY  - JOUR\n${t}`),
        anyText.map((t) => `@book{k,\n${t}`),
        anyText.map((t) => `@article{k,\ntitle = {${t}}}`),
      ),
      (text) => {
        accepted(text);
      },
    ),
    runs(400),
  );
});

// readImport sends a file that starts with a bracket to the CSL-JSON reader.
it('arbitrary JSON is an error or items the app can store', () => {
  const season = fc.constantFrom('constructor', '__proto__', 'toString', 'spring', 7, null);
  fc.assert(
    fc.property(
      fc.oneof(
        fc.jsonValue(),
        fc.array(
          fc.record(
            {
              type: fc.constantFrom('book', 'article-journal', 'chapter', 'webpage', 42, null),
              title: anyText,
              author: fc.oneof(
                fc.array(fc.oneof(anyText, fc.record({ family: anyText, given: anyText }, { requiredKeys: [] }))),
                anyText,
              ),
              issued: fc.oneof(
                anyText,
                fc.record(
                  { 'date-parts': fc.jsonValue(), season, literal: anyText, raw: anyText },
                  { requiredKeys: [] },
                ),
              ),
              DOI: anyText,
              ISBN: anyText,
              URL: anyText,
            },
            { requiredKeys: [] },
          ),
          { maxLength: 4 },
        ),
      ),
      (json) => {
        const text = JSON.stringify(json);
        accepted(text);
      },
    ),
    runs(300),
  );
});
