import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { validateSource } from '../model/gen/validate.js';
import { hostileString } from './hostile';
import { type PastedEntry, splitBibliography } from './paste';
import { sanitize } from './sanitize';

// The parts of a Works Cited or Bibliography line, and clipboard HTML, mixed with hostile strings.
const BIB = [
  'Smith, John',
  'Smith, John, and Mary van der Berg',
  'Bearden, Romare, et al',
  '. ',
  '“A Title.”',
  '"A Title,"',
  ' <i>Journal of Things</i>, ',
  ', vol. 3, no. 4, ',
  '1999',
  'Winter 2011',
  '12 Feb. 1991',
  'February 12, 1991',
  ', pp. 12–15.',
  ': 12-15',
  'Cambridge: Da Capo Press, 2003.',
  'www.example.com/a/b',
  'https://example.com/a',
  ', director',
  'Interview by Jane Doe.',
  'Letter to the editor.',
  'YouTube',
  '',
  '',
];
const HTML = [
  '<p>',
  '</p>',
  '<div>',
  '</div>',
  '<li>',
  '</li>',
  '<br>',
  '<br/>',
  '<h1>',
  '</h1>',
  '<i>',
  '</i>',
  '<em class="x">',
  '</em>',
  '<span style="font-style: italic">',
  '<span style="font-style:italic;color:red">',
  '</span>',
  '<script>',
  '</script>',
  '<style>',
  '</style>',
  '<!--',
  '-->',
  '<img src=x onerror=alert(1)>',
  '&nbsp;',
  '&#xa0;',
  '&#a;',
  '&#x110000;',
  '&#99999999999;',
  '&#xg;',
  '&#;',
  '&;',
  '&amp;lt;',
];
const mixed = (pieces: readonly string[]) =>
  fc.array(fc.oneof({ weight: 3, arbitrary: fc.constantFrom(...pieces) }, hostileString), { maxLength: 16 });
const text = mixed(BIB).map((p) => p.join(''));
const lines = fc.array(text, { maxLength: 6 }).map((l) => l.join('\n'));
const html = mixed([...HTML, ...BIB]).map((p) => p.join(''));

// What the sources page stores for an entry the student takes: the entry's csl, as it is.
const UUID = '01900000-0000-7000-8000-000000000000';
const asSource = (csl: PastedEntry['csl']) => ({
  id: UUID,
  order: 'a',
  csl: { ...csl, id: UUID },
  provenance: {},
  ids: {},
  blobs: {},
  annotation: '',
  createdAt: 'x',
  updatedAt: 'x',
});
const strings = (v: unknown): string[] =>
  typeof v === 'string'
    ? [v]
    : Array.isArray(v)
      ? v.flatMap(strings)
      : v && typeof v === 'object'
        ? Object.values(v).flatMap(strings)
        : [];

describe('a pasted bibliography, hostile input', () => {
  it('never throws, and every entry has text and a CSL type', () => {
    fc.assert(
      fc.property(lines, fc.option(html, { nil: undefined }), (t, h) => {
        for (const e of splitBibliography(t, h)) {
          expect(e.text).not.toBe('');
          expect(typeof e.csl.type).toBe('string');
        }
      }),
      { numRuns: 2000 },
    );
  });

  it('stores only citeproc markup: every string is what sanitize makes of it, and the entry fits the schema', () => {
    fc.assert(
      fc.property(lines, fc.option(html, { nil: undefined }), (t, h) => {
        for (const e of splitBibliography(t, h)) {
          for (const s of strings(e.csl)) expect(sanitize(s)).toBe(s);
          expect(validateSource(asSource(e.csl)), JSON.stringify(validateSource.errors)).toBe(true);
        }
      }),
      { numRuns: 2000 },
    );
  });
});

// Pasted text can be a whole document: reading it must stay linear in its length.
describe('a pasted bibliography, large input', () => {
  const big = (piece: string, tail = '') => piece.repeat(Math.ceil(100_000 / piece.length)) + tail;
  it.each([
    ['one line of initials', big('A. ')],
    ['one line of full stops', big('. ')],
    ['one line of sentences', big('Smith, John. ')],
    ['one line of quotes', big('“a” ')],
    ['one line of italics', big('<i>a</i> ')],
    ['one line of commas', big(', ')],
    ['many short lines', big('a\n')],
    ['many blank lines', big('\n')],
    ['many entries', big('Smith, John. “A Title.” <i>Journal</i>, vol. 3, no. 4, 1999, pp. 12-15.\n')],
    ['unclosed tags', big('<p><i>')],
    ['unclosed comments', big('<!-- ')],
    ['unclosed scripts', big('<script>')],
    ['entities', big('&amp;&#x41;&nbsp;')],
  ])('%s', (_, input) => {
    const start = performance.now();
    splitBibliography(input);
    splitBibliography(input, input);
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
