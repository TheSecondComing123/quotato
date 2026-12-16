import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { hostileString, schemaErrors, strings } from './hostile';
import { splitBibliography } from './paste';
import { sanitize } from './sanitize';

// A property test of a thousand runs takes a second or two alone; the default 5 s is too tight on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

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
          expect(schemaErrors(e.csl)).toBeUndefined();
        }
      }),
      { numRuns: 2000 },
    );
  });
});

// Pasted text can be a whole document: reading it must stay linear in its length. The clipboard's HTML is
// always well formed (the browser writes it from the page), so only well formed HTML is tried: the tag
// patterns scan to the end of the string from every "<" that never closes.
describe('a pasted bibliography, large input', () => {
  const big = (piece: string) => piece.repeat(Math.ceil(100_000 / piece.length));
  const entry = 'Smith, John. “A Title.” <i>Journal</i>, vol. 3, no. 4, 1999, pp. 12-15.';
  it.each([
    ['one line of initials', big('A. '), false],
    ['one line of full stops', big('. '), false],
    ['one line of sentences', big('Smith, John. '), false],
    ['one line of quotes', big('“a” '), false],
    ['one line of commas', big(', '), false],
    ['one line of angle brackets', big('<'), false],
    ['one line of unclosed tags', big('<i '), false],
    ['many short lines', big('a\n'), false],
    ['many blank lines', big('\n'), false],
    ['many entries', big(`${entry}\n`), false],
    ['many entries as HTML', `<div>${big(`<p>${entry}</p>`)}</div>`, true],
    ['italics', big('<i>a</i> '), true],
    ['spans', big('<span style="font-style:italic">a</span> '), true],
    ['entities', big('&amp;&#x41;&nbsp;&#a;'), true],
    ['scripts', big('<script>x</script>'), true],
    ['comments', big('<!-- x -->'), true],
  ])('%s', (_, input, html) => {
    const start = performance.now();
    splitBibliography(input);
    if (html) splitBibliography(input, input);
    expect(performance.now() - start).toBeLessThan(10_000);
  });
});
