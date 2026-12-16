import { expect, it } from 'vitest';
import * as Y from 'yjs';
import chicago17 from '../../../fixtures/golden/chicago17.json';
import mla9 from '../../../fixtures/golden/mla9.json';
import f3 from '../../../fixtures/imports/crossref-10.1177_0003122410368929.bib?raw';
import f2 from '../../../fixtures/imports/crossref-10.1177_0003122410368929.ris?raw';
import f1 from '../../../fixtures/imports/crossref-10.1353_cj.2011.0009.bib?raw';
import f0 from '../../../fixtures/imports/crossref-10.1353_cj.2011.0009.ris?raw';
import f5 from '../../../fixtures/imports/crossref-10.1353_sor.2004.0067.bib?raw';
import f4 from '../../../fixtures/imports/crossref-10.1353_sor.2004.0067.ris?raw';
import files from '../../../fixtures/imports/files.json';
import f8 from '../../../fixtures/imports/jstor-3528774.ris?raw';
import f6 from '../../../fixtures/imports/jstor-27551031.ris?raw';
import f7 from '../../../fixtures/imports/jstor-41403188.ris?raw';
import f10 from '../../../fixtures/imports/zoterobib.bib?raw';
import zoterobib from '../../../fixtures/imports/zoterobib.json';
import f9 from '../../../fixtures/imports/zoterobib.ris?raw';
import { createCiter } from '../cite/render';
import { addUnlessKnown } from '../model/dedup';
import type { CslItem } from '../model/types';
import { createProject, listSources } from '../model/ydoc';
import { readCslJson, readImport } from './import';
import { sanitize } from './sanitize';

// ZoteroBib's fields are Zotero's own CSL-JSON export of each item (imports/zoterobib.json); with its type,
// that is the CSL-JSON file Zotero writes.
const TYPES: Record<string, string> = {
  'zoterobib-kirk': 'book',
  'zoterobib-burns': 'chapter',
  'zoterobib-wiesel': 'book',
};
const file = zoterobib.cases.map((c) => ({
  id: `zotero-${c.id}`,
  type: TYPES[c.id] ?? 'article-journal',
  ...c.expected.fields,
}));

it('a CSL-JSON file imports with every field and renders the expected entry', () => {
  const r = readCslJson(JSON.stringify(file));
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  const doc = new Y.Doc();
  createProject(doc, { id: 'p', title: 'T', style: 'mla-9' });
  for (const item of r.value) addUnlessKnown(doc, item.csl, item.provenance);
  const sources = listSources(doc);
  for (const [i, c] of zoterobib.cases.entries()) {
    const s = sources[i];
    // Text is stored as citeproc's markup (R4): Hill & Wang as Hill &amp; Wang.
    const stored = Object.fromEntries(
      Object.entries(c.expected.fields).map(([k, v]) => [k, typeof v === 'string' ? sanitize(v) : v]),
    );
    expect(s?.csl).toEqual({ ...stored, type: file[i]?.type, id: s?.id });
    expect(Object.values(s?.provenance ?? {}).every((o) => o === 'csljson')).toBe(true);
  }
  // The same file again adds nothing: each item's DOI or ISBN is already here.
  for (const item of r.value) expect(addUnlessKnown(doc, item.csl, item.provenance).existing).toBe(true);
  expect(listSources(doc)).toHaveLength(zoterobib.cases.length);
});

// Quotato's own export.csl.json, or Zotero's: every golden input, written out and read back, cites the same.
it.each([
  ['mla-9', mla9.cases, 'entry'],
  ['chicago-17-notes', chicago17.cases, 'bibliography'],
] as const)('the %s goldens as a CSL-JSON file cite the same once imported', (style, cases, mode) => {
  const inputs = cases.map((c) => c.input as CslItem);
  const r = readCslJson(JSON.stringify(inputs));
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  const doc = new Y.Doc();
  createProject(doc, { id: 'p', title: 'T', style });
  const ids = r.value.map((item) => addUnlessKnown(doc, item.csl, item.provenance).id);
  const before = createCiter(style);
  before.setItems(inputs);
  const after = createCiter(style);
  after.setItems(listSources(doc).map((s) => s.csl));
  for (const [i, c] of inputs.entries()) {
    expect(after.render(ids[i] as string, mode)).toEqual(before.render(c.id, mode));
  }
});

it('one item on its own reads too; a file with an item that has no type, or not JSON, is refused', () => {
  expect(readCslJson(JSON.stringify(file[0]))).toMatchObject({ ok: true, value: [{ csl: { title: file[0]?.title } }] });
  expect(readCslJson(JSON.stringify([file[0], { title: 'x' }]))).toMatchObject({
    ok: false,
    error: { code: 'R003', detail: 'item 2: record has no type' },
  });
  expect(readCslJson('TY  - JOUR')).toMatchObject({ ok: false, error: { code: 'R003' } });
  expect(readCslJson('[]')).toMatchObject({ ok: false, error: { code: 'R003' } });
});

it('keeps markup out and drops values that aren’t CSL', () => {
  const r = readCslJson(JSON.stringify({ type: 'book', title: 'A <script>x</script>', author: 'nope', issued: 5 }));
  expect(r.ok && (r.value[0]?.csl as CslItem)).toMatchObject({ type: 'book' });
  expect(r.ok && JSON.stringify(r.value[0]?.csl)).not.toContain('<script>');
});

it('an imported platform as author or publisher arrives as where the work was found', () => {
  const r = readCslJson(
    JSON.stringify([
      { type: 'book', title: 'A', publisher: 'ProQuest' },
      { type: 'article-magazine', title: 'B', author: [{ literal: 'JSTOR' }, { family: 'Lee', given: 'Ann' }] },
      { type: 'webpage', title: 'About JSTOR', 'container-title': 'JSTOR', author: [{ literal: 'JSTOR' }] },
      { type: 'motion_picture', title: 'V', author: [{ literal: 'YouTube' }], publisher: 'YouTube' },
      { type: 'article-journal', title: 'J', 'container-title': 'JSTOR', publisher: 'ProQuest' },
      { type: 'article-magazine', title: 'D', 'container-title': 'JSTOR Daily', author: [{ literal: 'JSTOR' }] },
      { type: 'motion_picture', title: 'H', 'container-title': 'YouTube', publisher: 'YouTube' },
    ]),
  );
  if (!r.ok) throw new Error(r.error.detail);
  const [a, b, about, video, hosted, daily, onYouTube] = r.value;
  expect(a?.csl).toEqual({ type: 'book', title: 'A', archive: 'ProQuest' });
  expect(a?.provenance.archive).toBe('csljson');
  expect(b?.csl).toEqual({
    type: 'article-magazine',
    title: 'B',
    author: [{ family: 'Lee', given: 'Ann' }],
    archive: 'JSTOR',
  });
  expect(about?.csl.author).toEqual([{ literal: 'JSTOR' }]);
  expect(daily?.csl.author).toEqual([{ literal: 'JSTOR' }]);
  expect(onYouTube?.csl).not.toHaveProperty('publisher');
  expect(video?.csl).toEqual({ type: 'motion_picture', title: 'V', archive: 'YouTube' });
  expect(hosted?.csl).toEqual({ type: 'article-journal', title: 'J', 'container-title': 'JSTOR', archive: 'ProQuest' });
});

const texts: Record<string, string> = {
  'crossref-10.1353_cj.2011.0009.ris': f0,
  'crossref-10.1353_cj.2011.0009.bib': f1,
  'crossref-10.1177_0003122410368929.ris': f2,
  'crossref-10.1177_0003122410368929.bib': f3,
  'crossref-10.1353_sor.2004.0067.ris': f4,
  'crossref-10.1353_sor.2004.0067.bib': f5,
  'jstor-27551031.ris': f6,
  'jstor-41403188.ris': f7,
  'jstor-3528774.ris': f8,
  'zoterobib.ris': f9,
  'zoterobib.bib': f10,
};
const stored = (fields: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(fields)
      .filter(([k]) => k !== 'page') // pinned by the entry instead (files.json)
      // CSL-JSON's ISSN is one string; RIS writes several as "a, b".
      .map(([k, v]) => [k, Array.isArray(v) && k === 'ISSN' ? v.join(', ') : typeof v === 'string' ? sanitize(v) : v]),
  );

it.each(files.cases)('the $format file $id imports with its fields and renders the expected entry', (c) => {
  const r = readImport(texts[c.file] as string);
  if (!r.ok) throw new Error(r.error.detail);
  expect(r.value).toHaveLength(1);
  const [item] = r.value;
  expect(Object.values(item?.provenance ?? {}).every((o) => o === c.format)).toBe(true);
  expect(item?.csl).toMatchObject(stored(c.expected.fields));
  const [style, mode, entry] =
    'chicago17' in c.expected
      ? (['chicago-17-notes', 'bibliography', c.expected.chicago17] as const)
      : (['mla-9', 'entry', c.expected.mla9] as const);
  if (entry === null) return;
  const citer = createCiter(style);
  citer.setItems([{ ...(item?.csl as CslItem), id: 'x' }]);
  expect(citer.render('x', mode)).toMatchObject({ ok: true, value: { html: entry } });
});

it.each(['zoterobib.ris', 'zoterobib.bib'])('Zotero’s %s imports every item with ZoteroBib’s fields', (name) => {
  const r = readImport(texts[name] as string);
  if (!r.ok) throw new Error(r.error.detail);
  expect(r.value).toHaveLength(zoterobib.cases.length);
  for (const [i, c] of zoterobib.cases.entries()) {
    const fields: Record<string, unknown> = stored(c.expected.fields);
    // BibTeX has a month field and no day: the file says June 2010, not June 15.
    const parts = (fields.issued as { 'date-parts'?: number[][] } | undefined)?.['date-parts'];
    if (name.endsWith('.bib') && parts) fields.issued = { 'date-parts': parts.map((p) => p.slice(0, 2)) };
    expect(r.value[i]?.csl).toMatchObject(fields);
    // The same item from Zotero's CSL-JSON is already here: a second import adds nothing.
    const doc = new Y.Doc();
    createProject(doc, { id: 'p', title: 'T', style: 'mla-9' });
    const known = readCslJson(JSON.stringify([{ type: 'book', ...c.expected.fields }]));
    if (!known.ok) throw new Error(known.error.detail);
    addUnlessKnown(doc, known.value[0]?.csl as CslItem, {});
    const again = r.value[i];
    if (again && (again.csl.DOI || again.csl.ISBN))
      expect(addUnlessKnown(doc, again.csl, again.provenance).existing).toBe(true);
  }
});

it('a file that is none of the three, or a BibTeX file that doesn’t parse, is refused', () => {
  expect(readImport('Works Cited\nSmith, Ann. A Book. 2001.')).toMatchObject({ ok: false, error: { code: 'R003' } });
  expect(readImport('@article{a, title={T}')).toMatchObject({ ok: false, error: { code: 'R003' } });
  expect(readImport('TY  - JOUR\nER  - \n')).toMatchObject({ ok: false, error: { code: 'R003' } });
  expect(readImport('[{"type":"book","title":"A"}]')).toMatchObject({ ok: true, value: [{ csl: { title: 'A' } }] });
});

it('an RIS record missing its end, or with its tags indented, still reads as its own source', () => {
  const r = readImport(
    'TY  - JOUR\nTI  - First\nTY  - BOOK\nTI  - Second\nER  - \n  TY  - BOOK\n  TI  - Third\n  ER  - \n',
  );
  if (!r.ok) throw new Error(r.error.detail);
  expect(r.value.map((x) => x.csl.title)).toEqual(['First', 'Second', 'Third']);
});

it('a zero month or day in an RIS date is one the file doesn’t give', () => {
  const r = readImport('TY  - JOUR\nTI  - A\nPY  - 2020\nDA  - 2020/00/00/\nER  - \n');
  if (!r.ok) throw new Error(r.error.detail);
  expect(r.value[0]?.csl.issued).toEqual({ 'date-parts': [[2020]] });
  const m = readImport('TY  - JOUR\nTI  - A\nPY  - 2020\nDA  - 2020/05/00/\nER  - \n');
  expect(m.ok && m.value[0]?.csl.issued).toEqual({ 'date-parts': [[2020, 5]] });
});

it('text after an RIS record’s end stays out of it, a field there refuses the file, and an indented file reads', () => {
  const footer = readImport('TY  - JOUR\nTI  - A\nER  - \nExported by Library\nTY  - BOOK\nTI  - B\nER  - \n');
  if (!footer.ok) throw new Error(footer.error.detail);
  expect(footer.value.map((x) => x.csl.title)).toEqual(['A', 'B']);
  expect(readImport('TY  - JOUR\nTI  - A\nER  - \nAU  - Orphan, Ann\nTY  - BOOK\nTI  - B\nER  - \n')).toMatchObject({
    ok: false,
  });
  const indented = readImport('  TY  - JOUR\n  TI  - Indented\n  ER  - \n');
  expect(indented.ok && indented.value[0]?.csl.title).toBe('Indented');
});

it('RIS dates keep year, month and day by position, up to the first missing or impossible one, in every date', () => {
  const issued = (da: string) => {
    const r = readImport(`TY  - CHAP\nTI  - A\nPY  - 2020\nDA  - ${da}\nER  - \n`);
    return r.ok ? r.value[0]?.csl.issued : r.error.detail;
  };
  expect(issued('2020//09/')).toEqual({ 'date-parts': [[2020]] });
  expect(issued('2020/13/40/')).toEqual({ 'date-parts': [[2020]] });
  expect(issued('2020/05/40/')).toEqual({ 'date-parts': [[2020, 5]] });
  const r = readImport('TY  - EBOOK\nTI  - A\nDA  - 2020/00/00/\nY2  - 2026/12/00/\nER  - \n');
  if (!r.ok) throw new Error(r.error.detail);
  expect(JSON.stringify(r.value[0]?.csl)).not.toMatch(/,0\]|,0,/);
});

it('a season word that is also a property of every object stays text, and a month after it still reads', () => {
  const json = readCslJson(
    JSON.stringify([{ type: 'book', issued: { 'date-parts': [[2020]], season: 'constructor' } }]),
  );
  expect(json.ok && json.value[0]?.csl.issued).toEqual({ 'date-parts': [[2020]], season: 'constructor' });
  const r = readImport('TY  - JOUR\nTI  - A\nC1  - Full publication date: constructor 2020 Jul\nER  - \n');
  expect(r.ok && r.value[0]?.csl.issued).toEqual({ 'date-parts': [[2020, 7]] });
});

it('an entity that is a property of every object stays text', () => {
  const r = readImport('TY  - JOUR\nTI  - Salt &constructor; and sugar\nER  - \n');
  expect(r.ok && r.value[0]?.csl.title).toBe('Salt &amp;constructor; and sugar');
});

it('an RIS file whose lines end in a lone CR reads as it does with LF', () => {
  const lf = 'TY  - JOUR\nTI  - A\nAU  - Lee, Ann\nER  - \nTY  - BOOK\nTI  - B\nER  - \n';
  const r = readImport(lf.replace(/\n/g, '\r'));
  expect(r).toEqual(readImport(lf));
  expect(r.ok && r.value.map((x) => x.csl.title)).toEqual(['A', 'B']);
});

it('several ISSNs or ISBNs in an RIS record are kept wherever the SN lines fall', () => {
  const issn = readImport('TY  - JOUR\nTI  - A\nSN  - 0003-1224\nSN  - 1939-8271\nPY  - 2020\nER  - \n');
  expect(issn.ok && issn.value[0]?.csl.ISSN).toBe('0003-1224, 1939-8271');
  const isbn = readImport('TY  - BOOK\nTI  - A\nSN  - 9780226309958\nSN  - 0226309959\nPY  - 2020\nER  - \n');
  expect(isbn.ok && isbn.value[0]?.csl.ISBN).toBe('9780226309958');
});

it('an RIS record keeps every author past a blank line or at its end, and a title keeps a "  - " in it', () => {
  const r = readImport(
    'TY  - JOUR\nTI  - Salt  - a history\nAU  - Lee, Ann\nAU  - Ng, Bo\n\nPY  - 2020\nER  - \n' +
      'TY  - BOOK\nTI  - Salt and\n  sugar\nAU  - Lee, Ann\nAU  - Ng, Bo\nER  - \n',
  );
  expect(r.ok && r.value.map((x) => [x.csl.title, x.csl.author])).toEqual([
    [
      'Salt  - a history',
      [
        { family: 'Lee', given: 'Ann' },
        { family: 'Ng', given: 'Bo' },
      ],
    ],
    [
      'Salt and sugar',
      [
        { family: 'Lee', given: 'Ann' },
        { family: 'Ng', given: 'Bo' },
      ],
    ],
  ]);
});

it('a newspaper article in RIS keeps its byline as the author', () => {
  const r = readImport(
    'TY  - NEWS\nTI  - Headline\nAU  - Lee, Ann\nAU  - Ng, Bo\nT2  - The Times\nPY  - 2020\nER  - \n',
  );
  expect(r.ok && r.value[0]?.csl).toMatchObject({
    type: 'article-newspaper',
    author: [
      { family: 'Lee', given: 'Ann' },
      { family: 'Ng', given: 'Bo' },
    ],
  });
});

it('a repeated DOI or date line in an RIS record is read once, not a reason to refuse the file', () => {
  const r = readImport(
    'TY  - JOUR\nTI  - A\nDO  - 10.1234/x\nDO  - 10.1234/x\nPY  - 2020\nPY  - 2021\nDA  - 2020/05/06/\nDA  - 2021/01/01/\nER  - \n',
  );
  expect(r.ok && r.value[0]?.csl).toMatchObject({ DOI: '10.1234/x', issued: { 'date-parts': [[2020, 5, 6]] } });
});

it('an RIS record of type WEB reads as a webpage with its fields', () => {
  const r = readImport('TY  - WEB\nTI  - A page\nAU  - Lee, Ann\nUR  - https://example.org/a\nER  - \n');
  expect(r.ok && r.value[0]?.csl).toMatchObject({ type: 'webpage', title: 'A page', author: [{ family: 'Lee' }] });
});

it('a byte order mark at the start of a file is not part of its first record', () => {
  const r = readImport('\uFEFF\uFEFFTY  - JOUR\nTI  - A\nER  - \nTY  - BOOK\nTI  - B\nER  - \n');
  expect(r.ok && r.value.map((x) => x.csl.title)).toEqual(['A', 'B']);
  const json = readImport('\uFEFF[{"type":"book","title":"A"}]');
  expect(json.ok && json.value[0]?.csl.title).toBe('A');
});

it('a start page alone is the page, in a classic RIS record or in one Quotato wrote', () => {
  const classic = readImport('TY  - JOUR\nA1  - Lee, Ann\nT1  - A\nJO  - Journal\nY1  - 2020///\nSP  - 12\nER  - \n');
  expect(classic.ok && classic.value[0]?.csl).toMatchObject({ page: '12' });
  const own = readImport('TY  - JOUR\nID  - a\nSP  - 1-501\nTI  - A\nER  - \n');
  expect(own.ok && own.value[0]?.csl).toMatchObject({ page: '1-501' });
  const both = readImport('TY  - JOUR\nTI  - A\nSP  - 12\nEP  - 30\nER  - \n');
  expect(both.ok && both.value[0]?.csl).toEqual({ type: 'article-journal', title: 'A', page: '12-30' });
});

it('a file of blank lines is refused in a moment', () => {
  const t0 = performance.now();
  expect(readImport(`${' \n'.repeat(40000)}x`).ok).toBe(false);
  expect(performance.now() - t0).toBeLessThan(2000);
});

it('a title of nothing but "<" is read in a moment', () => {
  const t0 = performance.now();
  const r = readImport(`TY  - JOUR\nTI  - ${'<'.repeat(400000)}\nER  - \n`);
  expect(r.ok && r.value[0]?.csl.title).toBe('&lt;'.repeat(400000));
  expect(performance.now() - t0).toBeLessThan(2000);
});

it('an author of 20000 short words is read in a moment', () => {
  const t0 = performance.now();
  const r = readImport(`[{"type":"book","title":"T","author":["${'a b '.repeat(20000)}"]}]`);
  expect(r.ok).toBe(true);
  expect(performance.now() - t0).toBeLessThan(2000);
});

it('a title of 100000 nested <math> opens is text, not a stack overflow', () => {
  const r = readImport(`[{"type":"book","title":"x${'<math>'.repeat(100000)}y"}]`);
  expect(r.ok && r.value[0]?.csl.title).toBe('xy');
});

it('a BibTeX author of 100000 words is refused in a moment', () => {
  const t0 = performance.now();
  const r = readImport(`@article{k, title={T}, author={${'a b '.repeat(50000)}}}`);
  expect(r.ok).toBe(false);
  expect(performance.now() - t0).toBeLessThan(2000);
});

it('a line separator inside an RIS value stays in it', () => {
  const r = readImport('TY  - JOUR\nTI  - T\nPY  - 2001\nAB  - foo\u2028bar\nER  - \n');
  expect(r.ok && r.value[0]?.csl).toMatchObject({ issued: { 'date-parts': [[2001]] } });
  expect(r.ok && r.value[0]?.csl.abstract).toMatch(/^foo[\s\S]bar$/);
});

it('a repeated start page keeps the first, and repeated editors are all kept', () => {
  const r = readImport('TY  - CHAP\nTI  - T\nSP  - 1\nSP  - 9\nED  - Lee, Ann\nED  - Ng, Bo\nER  - \n');
  const csl = r.ok ? r.value[0]?.csl : undefined;
  expect(csl?.page).toBe('1');
  expect(csl?.editor).toHaveLength(2);
});
