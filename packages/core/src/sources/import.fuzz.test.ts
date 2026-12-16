import fc from 'fast-check';
import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { ris as exportRis } from '../cite/export';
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

// ---- RIS made from random fields

// Text as a file spells it, and as the project must store it. `stored` is written out by hand, not by sanitize():
// entities decode and re-escape, tags outside citeproc's subset go and their text stays, a stray bracket is text.
type Piece = { src: string; stored: string };
const same = (src: string): Piece => ({ src, stored: src });
const PIECES: Piece[] = [
  { src: '&amp;', stored: '&amp;' },
  { src: '&lt;', stored: '&lt;' },
  { src: '&gt;', stored: '&gt;' },
  { src: '&quot;', stored: '"' },
  { src: '&#169;', stored: '©' },
  { src: '&#x2014;', stored: '—' },
  { src: '&constructor;', stored: '&amp;constructor;' },
  { src: '&copy', stored: '&amp;copy' },
  { src: 'AT&T', stored: 'AT&amp;T' },
  { src: 'p < 0.05', stored: 'p &lt; 0.05' },
  { src: 'a > b', stored: 'a &gt; b' },
  same('<i>x</i>'),
  same('<sup>2</sup>'),
  { src: '<u>x</u>', stored: 'x' },
  { src: '<script>alert(1)</script>', stored: 'alert(1)' },
  { src: '<math><mi>x</mi></math>', stored: 'x' },
  { src: '</i>x', stored: 'x' },
  same('é'),
  same('e\u0301'),
  same('😀'),
  same('"q"'),
  same(' - '),
  same('--'),
];
const WORD = fc.stringMatching(/^[A-Za-z0-9]{1,8}$/).map(same);
const prose = fc
  .array(fc.oneof({ weight: 5, arbitrary: WORD }, { weight: 2, arbitrary: fc.constantFrom(...PIECES) }), {
    minLength: 1,
    maxLength: 8,
  })
  .map((ps) => ({ src: ps.map((p) => p.src).join(' '), stored: ps.map((p) => p.stored).join(' ') }))
  .filter((p) => p.src === p.src.trim());

const FAMILY = fc.oneof(
  fc.stringMatching(/^[A-Z][a-z]{1,8}$/),
  fc.constantFrom('Müller', 'Gonçalves', 'Łukasz', 'Nguyễn', 'van Gogh', "O'Brien", 'Smith-Jones', '李'),
);
const GIVEN = fc.oneof(fc.stringMatching(/^[A-Z][a-z]{1,8}$/), fc.constantFrom('Ann Marie', 'J.', 'José', 'W. E. B.'));
const person = fc.record({ family: FAMILY, given: GIVEN });
type Person = { family: string; given: string };

// Tags that never become the title or an author, and some the plugin has no use for.
// biome-ignore format: a table
const OTHER_TAGS = ['PY', 'DA', 'Y1', 'Y2', 'VL', 'IS', 'SP', 'EP', 'SN', 'DO', 'UR', 'PB', 'CY', 'AB', 'N1', 'N2', 'KW', 'LA', 'M3', 'C1', 'DB', 'DP', 'ID', 'AN', 'JO', 'JF', 'T2', 'T3', 'ST', 'XX', 'Q1', 'ZZ'];
const int = (min: number, max: number) => fc.integer({ min, max });
const risDate = fc.oneof(
  int(0, 2100).map(String),
  fc.tuple(int(0, 2100), int(0, 14), int(0, 40)).map(([y, m, d]) => `${y}/${m}/${d}/`),
  fc
    .tuple(int(1900, 2030), int(1, 12), fc.constantFrom('', '/', '//09/', '/00/00/'))
    .map(([y, m, e]) => `${y}/${m}${e}`),
  fc.constantFrom(
    '',
    'n.d.',
    '2020/',
    '/05/',
    'Full publication date: Fall, 1992',
    'Full publication date: Jul. - Aug., 1997',
    'Full publication date: constructor 2020',
  ),
  prose.map((p) => p.src),
);
const otherField = fc.tuple(
  fc.constantFrom(...OTHER_TAGS),
  fc.oneof(
    { weight: 3, arbitrary: prose.map((p) => p.src) },
    { weight: 2, arbitrary: risDate },
    { weight: 1, arbitrary: fc.constantFrom('', ' ', 'LONG') },
  ),
);

// Types where TI is the title and AU an author.
const RIS_TYPES = ['JOUR', 'BOOK', 'CHAP', 'GEN', 'EJOUR', 'EBOOK', 'CONF', 'THES', 'RPRT', 'ELEC', 'MGZN', 'NEWS'];
type Rec = { type: string; title: Piece; authors: Person[]; fields: [string, string][]; at: number; er: boolean };
const risRecord = fc.record({
  type: fc.constantFrom(...RIS_TYPES),
  title: prose,
  authors: fc.array(person, { maxLength: 4 }),
  fields: fc.array(otherField, { maxLength: 8 }),
  at: fc.nat(),
  er: fc.boolean(),
});
// The record's lines, with TI somewhere among the others.
function risLines(r: Rec): string[] {
  const lines = [
    ...r.authors.map((a) => `AU  - ${a.family}, ${a.given}`),
    ...r.fields.map(([t, v]) => `${t}  - ${v === 'LONG' ? 'x'.repeat(5000) : v}`),
  ];
  lines.splice(r.at % (lines.length + 1), 0, `TI  - ${r.title.src}`);
  return [`TY  - ${r.type}`, ...lines, ...(r.er ? ['ER  - '] : [])];
}
const risFile = (rs: Rec[], eol = '\n') => rs.map((r) => risLines(r).join(eol) + eol).join('');

const risRecords = fc.array(risRecord, { minLength: 1, maxLength: 4 });
const authorsOf = (r: Rec) => r.authors.map((a) => ({ family: sanitize(a.family), given: sanitize(a.given) }));

it('RIS records from random fields keep their title and authors, one source each, in order', () => {
  fc.assert(
    fc.property(risRecords, (rs) => {
      const r = accepted(risFile(rs));
      if (!r.ok) throw new Error(r.error.detail);
      expect(r.value.map((v) => v.csl.title)).toEqual(rs.map((x) => x.title.stored));
      expect(r.value.map((v) => v.csl.author ?? [])).toEqual(rs.map(authorsOf));
    }),
    runs(300),
  );
});

// Whatever carries a RIS file to us must not change what it says.
it('a RIS file reads the same with other line ends, a byte order mark, indented tags or blank lines between', () => {
  fc.assert(
    fc.property(risRecords, (rs) => {
      const file = risFile(rs);
      const read = readImport(file);
      const variants = [
        file.replace(/\n/g, '\r\n'),
        file.replace(/\n/g, '\r'),
        `\ufeff${file}`,
        file.replace(/^/gm, '  '),
        file.replace(/\n/g, '\n\n'),
        `${file}\n\n`,
      ];
      for (const v of variants) expect(readImport(v)).toEqual(read);
    }),
    runs(150),
  );
});

// ---- BibTeX made from random fields

// What the student's file spells in LaTeX, and the text it stands for.
const LATEX: Piece[] = [
  { src: '{\\"o}', stored: 'ö' },
  { src: "{\\'e}", stored: 'é' },
  { src: "\\'{e}", stored: 'é' },
  { src: '{\\ss}', stored: 'ß' },
  { src: '{\\o}', stored: 'ø' },
  { src: '{\\~n}', stored: 'ñ' },
  { src: '{\\c c}', stored: 'ç' },
  { src: '{\\v s}', stored: 'š' },
  { src: '{\\L}', stored: 'Ł' },
  { src: '\\&', stored: '&amp;' },
  { src: '\\%', stored: '%' },
  { src: '\\$', stored: '$' },
  { src: '\\_', stored: '_' },
  { src: '--', stored: '–' },
  { src: '---', stored: '—' },
  { src: '\\emph{x}', stored: '<i>x</i>' },
  { src: '\\textbf{x}', stored: '<b>x</b>' },
  { src: '{Abc}', stored: 'Abc' },
  { src: '{{Abc}}', stored: 'Abc' },
  { src: '{A {b} c}', stored: 'A b c' },
  same('é'),
];
const latex = fc
  .array(fc.oneof({ weight: 3, arbitrary: WORD }, { weight: 2, arbitrary: fc.constantFrom(...LATEX) }), {
    minLength: 1,
    maxLength: 6,
  })
  .map((parts) => ({
    parts,
    src: parts.map((p) => p.src).join(' '),
    stored: parts.map((p) => p.stored).join(' '),
  }));

// A name as BibTeX writes it: "Family, Given", "Given Family", or a corporate author in braces.
// (a lowercase particle is the name parser's to move: "van Gogh, Vincent" is family Gogh, particle van.)
const bibName = fc.oneof(
  fc
    .record({ family: FAMILY.filter((f) => !f.includes(' ')), given: GIVEN })
    .map((p) => ({ src: `${p.family}, ${p.given}`, stored: p })),
  fc
    .tuple(fc.stringMatching(/^[A-Z][a-z]{1,8}$/), fc.stringMatching(/^[A-Z][a-z]{1,8}$/))
    .map(([g, f]) => ({ src: `${g} ${f}`, stored: { family: f, given: g } })),
  WORD.map((w) => ({ src: `{${w.src} Corp}`, stored: { family: `${w.src} Corp` } })),
);

const BIB_TYPES = [
  'book',
  'article',
  'inbook',
  'incollection',
  'inproceedings',
  'misc',
  'phdthesis',
  'techreport',
  'online',
];
// biome-ignore format: a table
const BIB_FIELDS = ['year', 'month', 'journal', 'volume', 'number', 'pages', 'doi', 'url', 'publisher', 'address', 'note', 'abstract', 'keywords', 'isbn', 'issn', 'booktitle', 'editor', 'edition', 'xx_custom'];
const bibKey = fc.stringMatching(/^[A-Za-z][A-Za-z0-9:_-]{0,10}$/);
type Entry = {
  type: string;
  key: string;
  title: Piece & { parts: Piece[] };
  authors: { src: string; stored: object }[];
  fields: [string, string][];
  quote: 'braces' | 'quotes' | 'concat';
  paren: boolean;
  gap: string;
};
const bibEntry = fc.record({
  type: fc.constantFrom(...BIB_TYPES),
  key: bibKey,
  title: latex,
  authors: fc.array(bibName, { maxLength: 4 }),
  fields: fc.array(
    fc.tuple(
      fc.constantFrom(...BIB_FIELDS),
      fc.oneof(
        latex.map((l) => l.src),
        int(0, 3000).map(String),
        fc.constantFrom('', 'jan', 'x'.repeat(40)),
      ),
    ),
    { maxLength: 6 },
  ),
  quote: fc.constantFrom('braces', 'quotes', 'concat'),
  paren: fc.boolean(),
  gap: fc.constantFrom('\n  ', ' ', '\n\t', '\n\n'),
});
// Text a BibTeX file may hold around its entries, which the parser must skip whole.
const aside = fc.constantFrom(
  '',
  '% a comment, with a { in it',
  'Exported by a library',
  '@comment{ a {nested} comment }',
  '@preamble{ "\\newcommand{\\noopsort}[1]{}" }',
  '@string{pub = "Press"}',
  '@string{ me = {Lee, Ann} }',
);

function bibText(e: Entry): string {
  const [open, close] = e.paren ? ['(', ')'] : ['{', '}'];
  const title =
    e.quote === 'braces'
      ? `{${e.title.src}}`
      : e.quote === 'quotes'
        ? `"${e.title.src}"`
        : `"${e.title.parts[0]?.src} " # {${e.title.parts
            .slice(1)
            .map((p) => p.src)
            .join(' ')}}`;
  const fields = [
    `title = ${title}`,
    ...(e.authors.length ? [`author = {${e.authors.map((a) => a.src).join(' and ')}}`] : []),
    ...e.fields.map(([k, v]) => `${k} = ${/^\d+$/.test(v) || v === 'jan' ? v : `{${v}}`}`),
  ];
  return `@${e.type}${open}${e.key},${e.gap}${fields.join(`,${e.gap}`)}${e.gap}${close}`;
}
const bibEntries = fc.array(fc.tuple(bibEntry, aside), { minLength: 1, maxLength: 4 });
const bibFile = (es: [Entry, string][], eol = '\n') =>
  es
    .map(([e, a]) => `${a}${eol}${bibText(e)}${eol}`)
    .join(eol)
    .replace(/\n/g, eol);

it('BibTeX entries from random fields keep their title and authors, one source each, in order', () => {
  fc.assert(
    fc.property(bibEntries, (es) => {
      const r = accepted(bibFile(es));
      if (!r.ok) throw new Error(r.error.detail);
      expect(r.value.map((v) => v.csl.title)).toEqual(es.map(([e]) => e.title.stored));
      expect(r.value.map((v) => v.csl.author ?? [])).toEqual(es.map(([e]) => e.authors.map((a) => a.stored)));
    }),
    runs(300),
  );
});

it('a BibTeX file reads the same with other line ends or a byte order mark', () => {
  fc.assert(
    fc.property(bibEntries, (es) => {
      const read = readImport(bibFile(es));
      for (const eol of ['\r\n', '\r']) expect(readImport(bibFile(es, eol))).toEqual(read);
      expect(readImport(`\ufeff${bibFile(es)}`)).toEqual(read);
    }),
    runs(150),
  );
});

// ---- Quotato's own RIS export, read back

// RIS has no markup, and a name with no given part is one string.
const plain = (s: string) => s.replace(/<[^>]*>/g, '');
const flat = (v: unknown): unknown =>
  typeof v === 'string'
    ? plain(v)
    : Array.isArray(v)
      ? v.map(flat)
      : v && typeof v === 'object'
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, flat(x)]))
        : v;
const asLiteral = (names: unknown) =>
  Array.isArray(names)
    ? names.map((n: { family?: string; given?: string }) => (n.family && !n.given ? { literal: n.family } : n))
    : undefined;

// A record with every field RIS can carry for a citation, each there or not.
const some = <T>(a: fc.Arbitrary<T>) => fc.option(a, { nil: undefined });
const cleanRecord = fc.record({
  // JOUR only: for the other types the plugin's RIS writer leaves out some field it reads (a book's SN, a thesis's
  // pages, an article's editors), so those records don't come back whole whatever the importer does.
  type: fc.constant('JOUR'),
  title: prose,
  authors: fc.array(person, { maxLength: 3 }),
  container: some(prose),
  year: some(int(1000, 2030)),
  when: some(fc.tuple(int(1, 12), int(1, 28))),
  volume: some(int(1, 300)),
  issue: some(int(1, 12)),
  pages: some(fc.tuple(int(1, 500), int(501, 900))),
  doi: some(fc.stringMatching(/^10\.[0-9]{4,6}\/[a-z0-9]{3,12}$/)),
  url: some(fc.stringMatching(/^https:\/\/[a-z]{3,10}\.org\/[a-z0-9]{1,10}$/)),
  publisher: some(prose),
  place: some(prose),
  issn: some(fc.stringMatching(/^[0-9]{4}-[0-9]{3}[0-9X]$/)),
});
type Clean = typeof cleanRecord extends fc.Arbitrary<infer T> ? T : never;
function cleanText(c: Clean): string {
  const lines = [
    `TY  - ${c.type}`,
    `TI  - ${c.title.src}`,
    ...c.authors.map((a) => `AU  - ${a.family}, ${a.given}`),
    ...(c.container ? [`T2  - ${c.container.src}`] : []),
    ...(c.year ? [`PY  - ${c.year}`] : []),
    ...(c.year && c.when ? [`DA  - ${c.year}/${c.when[0]}/${c.when[1]}/`] : []),
    ...(c.volume ? [`VL  - ${c.volume}`] : []),
    ...(c.issue ? [`IS  - ${c.issue}`] : []),
    ...(c.pages ? [`SP  - ${c.pages[0]}`, `EP  - ${c.pages[1]}`] : []),
    ...(c.doi ? [`DO  - ${c.doi}`] : []),
    ...(c.url ? [`UR  - ${c.url}`] : []),
    ...(c.publisher ? [`PB  - ${c.publisher.src}`] : []),
    ...(c.place ? [`CY  - ${c.place.src}`] : []),
    ...(c.issn ? [`SN  - ${c.issn}`] : []),
    'ER  - ',
  ];
  return `${lines.join('\n')}\n`;
}

it('a RIS export of what was imported reads back as the same fields', () => {
  fc.assert(
    fc.property(fc.array(cleanRecord, { minLength: 1, maxLength: 3 }), (cs) => {
      const first = readImport(cs.map(cleanText).join(''));
      if (!first.ok) throw new Error(first.error.detail);
      const items = first.value.map((v, i) => ({ ...v.csl, id: `i${i}` }));
      const back = readImport(exportRis(items as never));
      if (!back.ok) throw new Error(back.error.detail);
      const want = items.map(({ id, ...csl }) =>
        flat({ ...csl, author: asLiteral((csl as { author?: unknown }).author) }),
      );
      expect(back.value.map((v) => v.csl)).toEqual(want);
    }),
    runs(200),
  );
});

// ---- Large input

// Anything the importer takes in comes out as items or as its own refusal, and in a bounded time.
const BOUND_MS = 2000;
const within = (text: string) => {
  const t0 = performance.now();
  const r = readImport(text);
  const ms = performance.now() - t0;
  if (!r.ok) expect(r.error.code).toBe('R003');
  expect(ms, `${text.length} characters took ${Math.round(ms)} ms`).toBeLessThan(BOUND_MS);
  return r;
};

const UNITS = [
  ' \n',
  '\n',
  '\r',
  '<',
  '<a ',
  '</',
  '<math>',
  '<i>',
  '</i>',
  '<span class="nocase">',
  '&',
  '&#',
  '&#x',
  '&amp',
  '{',
  '}',
  '\\',
  '\\"',
  '\\emph{',
  '"',
  '#',
  ',',
  ' and ',
  'a b ',
  'a, b ',
  'TY  - ',
  'AU  - x\n',
  '@a{',
  '@',
  '%',
  '\0',
  'é',
  '1/',
  'Spring ',
];
const WRAPS: ((body: string) => string)[] = [
  (b) => b,
  (b) => `TY  - JOUR\nTI  - ${b}\nER  - \n`,
  (b) => `TY  - JOUR\nTI  - T\nAU  - ${b}\nER  - \n`,
  (b) => `TY  - JOUR\nTI  - T\nDA  - ${b}\nER  - \n`,
  (b) => `@article{k, title={${b}}}`,
  // Cut short: the BibTeX plugin's own name parser is quadratic, and takes seconds on a 100 KB author list.
  (b) => `@article{k, title={T}, author={${b.slice(0, 20000)}}}`,
  (b) => `@article{k, title={T}, date={${b}}}`,
  (b) => `@article{k, title=${b}}`,
  (b) => JSON.stringify([{ type: 'book', title: b }]),
  (b) => JSON.stringify([{ type: 'book', title: 'T', author: [b] }]),
  (b) => JSON.stringify([{ type: 'book', title: 'T', issued: b }]),
];

it('a long run of one piece of syntax is read or refused in a bounded time', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...UNITS),
      fc.nat(WRAPS.length - 1),
      fc.integer({ min: 20000, max: 300000 }),
      (unit, w, size) => {
        within((WRAPS[w] as (b: string) => string)(unit.repeat(Math.ceil(size / unit.length))));
      },
    ),
    runs(60),
  );
});

it('thousands of records are all read, in a bounded time', () => {
  fc.assert(
    fc.property(fc.constantFrom('ris', 'bibtex'), fc.integer({ min: 1000, max: 4000 }), (kind, n) => {
      const file = Array.from({ length: n }, (_, i) =>
        kind === 'ris'
          ? `TY  - JOUR\nTI  - Title ${i}\nAU  - Lee, Ann\nPY  - 2020\nER  - \n`
          : `@article{k${i}, title={Title ${i}}, author={Lee, Ann}, year=2020}\n`,
      ).join('');
      const r = within(file);
      expect(r.ok && r.value.length).toBe(n);
    }),
    runs(8),
  );
});
