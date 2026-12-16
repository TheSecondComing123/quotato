import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { detect, findIsbn, isbn13 } from './detect';
import { hostileString } from './hostile';

// A property test of a thousand runs takes a second or two alone; the default 5 s is too tight on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const SPACE = fc.constantFrom('', ' ', '\n', '\t', '\r\n', ' ', '  ');

describe('detect, hostile input', () => {
  it('never throws, and what it returns is well formed', () => {
    fc.assert(
      fc.property(hostileString, (s) => {
        const id = detect(s);
        if (!id) return;
        if (id.kind === 'doi') expect(id.value).toMatch(/^10\.\d{4,9}\/./);
        if (id.kind === 'isbn') {
          expect(id.value).toMatch(/^(?:\d{9}[\dX]|\d{13})$/);
          expect(isbn13(id.value)).not.toBeNull();
        }
        if (id.kind === 'url') {
          const u = new URL(id.value);
          expect(['http:', 'https:']).toContain(u.protocol);
          expect([u.username, u.password, u.hash]).toEqual(['', '', '']);
          expect(u.hostname).toContain('.');
          expect(u.href).toBe(id.value);
        }
      }),
      { numRuns: 3000 },
    );
  });

  it('gives the same answer for the same text, with or without whitespace around it', () => {
    fc.assert(
      fc.property(hostileString, SPACE, SPACE, (s, before, after) => {
        expect(detect(`${before}${s}${after}`)).toEqual(detect(s));
      }),
      { numRuns: 1500 },
    );
  });

  it('finds the same ISBN again in its own output', () => {
    fc.assert(
      fc.property(hostileString, (s) => {
        const isbn = findIsbn(s);
        if (isbn) expect(findIsbn(isbn)).toBe(isbn);
      }),
      { numRuns: 1500 },
    );
  });

  it('reads a URL it returned as the same URL', () => {
    fc.assert(
      fc.property(hostileString, (s) => {
        const id = detect(s);
        if (id?.kind === 'url') expect(detect(id.value)).toEqual(id);
      }),
      { numRuns: 1500 },
    );
  });
});

// Well-formed identifiers, written the ways a student pastes them.
const digits = (n: number) => fc.array(fc.integer({ min: 0, max: 9 }), { minLength: n, maxLength: n });
const check13 = (d: number[]) => (10 - (d.reduce((sum, x, i) => sum + x * (i % 2 ? 3 : 1), 0) % 10)) % 10;
const isbn13Digits = fc.tuple(fc.constantFrom(978, 979), digits(9)).map(([p, d]) => {
  const first12 = [...String(p).split('').map(Number), ...d];
  return [...first12, check13(first12)].join('');
});
// 978 + the first nine digits + a check digit gives the ISBN-10 for the 978 case.
const isbn10Digits = digits(9).map((d) => {
  const sum = d.reduce((s, x, i) => s + (10 - i) * x, 0);
  const c = (11 - (sum % 11)) % 11;
  return `${d.join('')}${c === 10 ? 'X' : c}`;
});
const spaced = (s: string) =>
  fc
    .array(fc.constantFrom('', ' ', '-'), { minLength: s.length - 1, maxLength: s.length - 1 })
    .map((seps) => [...s].map((c, i) => c + (seps[i] ?? '')).join(''));

const SAFE = fc.stringMatching(/^[A-Za-z0-9._;:/-]{0,12}$/);
const piece = fc.oneof(
  SAFE,
  SAFE.map((s) => `(${s})`),
);
const doiSuffix = fc.tuple(fc.array(piece, { maxLength: 4 }), fc.stringMatching(/^[A-Za-z0-9]$/)).map(
  ([p, end]) =>
    // starts and ends with a letter or digit, so no sentence punctuation or closing bracket is read off it
    `a${p.join('')}${end}`,
);
const doi = fc.tuple(fc.integer({ min: 1000, max: 999_999_999 }), doiSuffix).map(([p, s]) => `10.${p}/${s}`);

describe('detect, well-formed identifiers', () => {
  it('finds an ISBN-13 or ISBN-10 in a sentence, hyphenated or spaced or not', () => {
    const written = fc
      .oneof(isbn13Digits, isbn10Digits)
      .chain((isbn) => fc.tuple(fc.constant(isbn), fc.oneof(fc.constant(isbn), spaced(isbn))));
    fc.assert(
      fc.property(
        written,
        fc.constantFrom('', 'ISBN ', 'ISBN: ', 'see '),
        fc.constantFrom('', '.', ' 2nd printing', ')', ';'),
        ([isbn, text], lead, tail) => {
          expect(detect(`${lead}${text}${tail}`)).toEqual({ kind: 'isbn', value: isbn });
        },
      ),
      { numRuns: 500 },
    );
  });

  it('finds a DOI bare, prefixed, in a link, in brackets or ending a sentence', () => {
    fc.assert(
      fc.property(doi, (d) => {
        const want = { kind: 'doi', value: d };
        const suffix = d.slice(d.indexOf('/') + 1);
        expect(detect(d)).toEqual(want);
        expect(detect(`doi:${d}`)).toEqual(want);
        expect(detect(`DOI: ${d}.`)).toEqual(want);
        expect(detect(`(${d}),`)).toEqual(want);
        expect(detect(`"${d}";`)).toEqual(want);
        expect(detect(`https://doi.org/${d}`)).toEqual(want);
        expect(detect(`https://doi.org/${d}?via=x#top`)).toEqual(want);
        expect(detect(`https://doi.org/${d.slice(0, d.indexOf('/'))}/${encodeURIComponent(suffix)}`)).toEqual(want);
        expect(detect(`https://doi.org/${d.replace('/', '%2F')}`)).toEqual(want);
      }),
      { numRuns: 500 },
    );
  });

  it('finds a web address, and drops its fragment', () => {
    fc.assert(
      fc.property(
        fc.webUrl({
          authoritySettings: { withUserInfo: false, withPort: false, withIPv4: false, withIPv6: false },
          withFragments: true,
          withQueryParameters: true,
        }),
        (url) => {
          fc.pre(!/10\.\d{4,9}/.test(url));
          const u = new URL(url);
          u.hash = '';
          expect(detect(url)).toEqual({ kind: 'url', value: u.href });
        },
      ),
      { numRuns: 500 },
    );
  });
});

// Pasted text can be a whole page: finding an identifier must stay linear in its length.
describe('detect, large input', () => {
  const big = (piece: string, tail = '') => piece.repeat(Math.ceil(200_000 / piece.length)) + tail;
  it.each([
    ['closing brackets after a DOI', big(')', ''), '10.1234/a'],
    ['full stops after a DOI', big('.'), '10.1234/a'],
    ['query marks after a DOI link', big('?'), 'https://doi.org/10.1234/a'],
    ['percent escapes in a DOI link', big('%2F'), 'https://doi.org/10.1234/a'],
    ['digits that never become an ISBN', big('1'), ''],
    ['digits with spaces', big('1 '), ''],
    ['digits with hyphens', big('1-'), ''],
    ['a long web address', big('a'), 'https://example.com/'],
    ['"10." again and again', big('10.1234/'), ''],
    ['"10.1234" with no slash', big('10.1234 '), ''],
  ])('%s', (_, tail, lead) => {
    const start = performance.now();
    detect(lead + tail);
    expect(performance.now() - start).toBeLessThan(8000);
  });
});
