import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import chicago17 from '../../../fixtures/golden/chicago17.json';
import mla9 from '../../../fixtures/golden/mla9.json';
import { createCiter, type Locator, type Mode } from '../cite/render';
import { detect } from '../sources/detect';
import { sanitize, unescapeText } from '../sources/sanitize';
import {
  emptyForm,
  type FormFields,
  type FormKind,
  formToCsl,
  saveForm,
  sourceToForm,
  speakerForm,
  speakerFromForm,
} from './forms';
import type { CslItem, Source, StyleId } from './types';
import { createSource, readSource } from './ydoc';

// What a student types into the form for every book, journal article and interview golden (R2).
const p = (given: string, family: string) => ({ given, family });
const typed: Record<string, [FormKind, Partial<FormFields>]> = {
  'mla-ball-book': [
    'book',
    { people: [p('Lucille', 'Ball')], title: 'Love, Lucy', publisher: 'Berkley', year: '1996' },
  ],
  'mla-spencer-multivolume': [
    'book',
    {
      people: [p('Herbert', 'Spencer')],
      title: 'The Principles of Biology',
      volume: '1',
      publisher: 'D. Appleton',
      year: '1864',
    },
  ],
  'chi-kershaw-book-one-author': [
    'book',
    {
      people: [p('Alex', 'Kershaw')],
      title: "The Bedford Boys: One American Town's Ultimate D-Day Sacrifice",
      publisher: 'Da Capo Press',
      place: 'Cambridge',
      year: '2003',
    },
  ],
  'chi-klingaman-book-two-authors': [
    'book',
    {
      people: [p('William K.', 'Klingaman'), p('Nicholas P.', 'Klingaman')],
      title: 'The Year Without Summer: 1816 and the Volcano That Darkened the World and Changed History',
      publisher: "St. Martin's Press",
      place: 'New York',
      year: '2013',
    },
  ],
  'chi-kennedy-book-three-authors': [
    'book',
    {
      people: [p('David M.', 'Kennedy'), p('Lizabeth', 'Cohen'), p('Thomas', 'Bailey')],
      title: 'The American Pageant: A History of the American People',
      publisher: 'Wadsworth',
      place: 'Boston',
      year: '2010',
    },
  ],
  'mla-frost-journal-season': [
    'article-journal',
    {
      people: [p('Jennifer', 'Frost')],
      title: 'Hollywood Gossip as Public Sphere: Hedda Hopper, Reader-Respondents, and the Red Scare, 1947–65',
      container: 'Cinema Journal',
      volume: '50',
      issue: '2',
      year: '2011',
      month: 's4',
      pages: '84-103',
    },
  ],
  'mla-schrecker-journal-page-range': [
    'article-journal',
    {
      people: [p('Ellen', 'Schrecker')],
      title: 'McCarthyism: Political Repression and the Fear of Communism',
      container: 'Social Research',
      volume: '71',
      issue: '4',
      year: '2004',
      month: 's4',
      pages: '1041-1086',
    },
  ],
  'mla-pontikes-three-authors': [
    'article-journal',
    {
      people: [p('Elizabeth', 'Pontikes'), p('Giacomo', 'Negro'), p('Hayagreeva', 'Rao')],
      title:
        'Stained Red: A Study of Stigma by Association to Blacklisted Artists during the "Red Scare" in Hollywood, 1945 to 1960',
      container: 'American Sociological Review',
      volume: '75',
      issue: '3',
      year: '2010',
      month: '6',
      pages: '456-478',
    },
  ],
  'chi-wolkinson-journal-print': [
    'article-journal',
    {
      people: [p('Benjamin W.', 'Wolkinson')],
      title: 'Labor and the Jewish Tradition: A Reappraisal',
      container: 'Jewish Social Studies',
      volume: '40',
      issue: '3',
      year: '1978',
      pages: '231-238',
    },
  ],
  'chi-ballek-journal-jstor': [
    'article-journal',
    {
      people: [p('Barry J.', 'Ballek')],
      title: 'When the Ends Justify the Means: Thomas Jefferson and the Louisiana Purchase',
      container: 'Presidential Studies Quarterly',
      volume: '22',
      issue: '4',
      year: '1992',
      month: 's3',
      pages: '679-696',
      url: 'https://www.jstor.org/stable/27551031',
    },
  ],
  'chi-johnson-telephone-interview': [
    'interview',
    { people: [p('Matthew', 'Johnson')], genre: 'Telephone interview', year: '2012', month: '5', day: '1' },
  ],
  'chi-williams-in-person-interview': [
    'interview',
    { people: [p('Sandra', 'Williams')], place: 'Omaha, Nebraska', year: '2021', month: '8', day: '20' },
  ],
};

type Golden = { id: string; html: string; style: StyleId; mode: Mode; locator?: Locator | undefined };
const goldens: Golden[] = [];
for (const c of mla9.cases) {
  if (!typed[c.id]) continue;
  goldens.push({ id: c.id, style: 'mla-9', mode: 'entry', html: c.entry });
  if (c.inText)
    goldens.push({ id: c.id, style: 'mla-9', mode: 'intext', html: c.inText.html, locator: c.inText.locator });
}
for (const c of chicago17.cases) {
  if (!typed[c.id]) continue;
  const chi = { id: c.id, style: 'chicago-17-notes' as const };
  goldens.push({ ...chi, mode: 'bibliography', html: c.bibliography });
  if (c.noteFull) goldens.push({ ...chi, mode: 'noteFull', html: c.noteFull.html, locator: c.noteFull.locator });
  if (c.noteShort) goldens.push({ ...chi, mode: 'noteShort', html: c.noteShort.html, locator: c.noteShort.locator });
}

const form = (id: string) => {
  const [kind, fields] = typed[id] as [FormKind, Partial<FormFields>];
  return { ...emptyForm(kind), ...fields };
};
const asItem = (csl: object, id = 'x'): CslItem =>
  ({ ...Object.fromEntries(Object.entries(csl).filter(([, v]) => v !== undefined)), id }) as CslItem;
const citers = {
  'mla-9': createCiter('mla-9'),
  'chicago-17-notes': createCiter('chicago-17-notes'),
  'apa-7': createCiter('apa-7'),
};

describe('manual forms render to their goldens', () => {
  it('cover every book, journal article and interview golden', () => {
    expect(new Set(goldens.map((g) => g.id)).size).toBe(Object.keys(typed).length);
  });

  it.each(goldens.map((g) => [`${g.id} ${g.mode}`, g] as const))('%s', (_, g) => {
    const citer = citers[g.style];
    // citeproc caches bibliography entries by id, so each case keeps its own.
    citer.setItems([asItem(formToCsl(form(g.id)), g.id)]);
    const r = citer.render(g.id, g.mode, g.locator);
    expect(r.ok && r.value.html).toBe(g.html);
  });

  it.each(Object.keys(typed))('%s: prefilling the form from its own output gives the same CSL', (id) => {
    const csl = asItem(formToCsl(form(id)));
    const again = asItem(formToCsl(sourceToForm({ csl, ids: {} })));
    expect(again).toEqual(csl);
  });
});

describe('saveForm', () => {
  it('a failed lookup opens prefilled with its DOI, and saving makes it a typed source', () => {
    const doc = new Y.Doc();
    const id = createSource(doc, {
      csl: { type: 'article-journal' },
      ids: { doi: '10.1353/nope.1' },
      lookup: 'failed',
    });
    const f = sourceToForm(readSource(doc, id) as never);
    expect(f).toMatchObject({ kind: 'article-journal', doi: '10.1353/nope.1', title: '' });
    saveForm(doc, { ...f, title: 'Found it', people: [p('A', 'B')] }, id, f);
    const s = readSource(doc, id);
    expect(s?.lookup).toBeUndefined();
    expect(s?.csl).toMatchObject({ title: 'Found it', DOI: '10.1353/nope.1', author: [{ family: 'B', given: 'A' }] });
    expect(s?.provenance).toMatchObject({ title: 'typed', DOI: 'typed', type: 'typed' });
    expect(s?.ids).toEqual({ doi: '10.1353/nope.1' });
  });

  it('an edit writes only what changed from the opened form; the rest keep their value and origin', () => {
    const doc = new Y.Doc();
    const author = [{ given: 'Vincent', family: 'Gogh', 'non-dropping-particle': 'van' }];
    const issued = { 'date-parts': [[2020], [2021]], circa: true };
    const id = createSource(doc, {
      csl: { type: 'book', title: 'Teh Letters', author, issued, publisher: 'P', DOI: '10.1/vg' },
      provenance: {
        type: 'crossref',
        title: 'crossref',
        author: 'crossref',
        issued: 'crossref',
        publisher: 'crossref',
        DOI: 'crossref',
      },
      ids: { doi: '10.1/vg' },
    });
    const opened = sourceToForm(readSource(doc, id) as never);
    saveForm(doc, { ...opened, title: 'The Letters' }, id, opened);
    const s = readSource(doc, id);
    expect(s?.csl).toMatchObject({ title: 'The Letters', author, issued, publisher: 'P', DOI: '10.1/vg' });
    expect(s?.provenance).toMatchObject({ title: 'typed', author: 'crossref', issued: 'crossref', DOI: 'crossref' });
    expect(s?.ids).toEqual({ doi: '10.1/vg' });
  });

  it('switching kind clears the old kind’s fields and identifiers, shown or not', () => {
    const doc = new Y.Doc();
    const id = createSource(doc, {
      csl: { type: 'book', title: 'T', publisher: 'P', editor: [{ family: 'E' }], ISBN: '9780140449136' },
      provenance: { title: 'crossref', publisher: 'crossref', editor: 'crossref', ISBN: 'crossref' },
      ids: { isbn: ['9780140449136'] },
    });
    const opened = sourceToForm(readSource(doc, id) as never);
    saveForm(doc, { ...emptyForm('interview'), people: [p('S', 'W')], year: '2021' }, id, opened);
    expect(readSource(doc, id)?.ids).toEqual({});
    const csl = readSource(doc, id)?.csl;
    expect(csl).toEqual({
      id,
      type: 'interview',
      author: [{ family: 'W', given: 'S' }],
      interviewer: [{ literal: 'author' }],
      issued: { 'date-parts': [[2021]] },
    });
  });

  const lookedUp = (csl: Record<string, unknown>, ids: Source['ids'] = {}) => {
    const doc = new Y.Doc();
    const provenance = Object.fromEntries(Object.keys(csl).map((k) => [k, 'crossref' as const]));
    const id = createSource(doc, { csl: csl as never, provenance, ids, lookup: 'done' });
    return { doc, id, opened: sourceToForm(readSource(doc, id) as never) };
  };

  it('a DOI typed while another kind showed never reaches a book', () => {
    const { doc, id, opened } = lookedUp({ type: 'book', title: 'B', DOI: '10.1234/b' }, { doi: '10.1234/b' });
    saveForm(doc, { ...opened, doi: '10.9999/other' }, id, opened);
    expect(readSource(doc, id)?.csl.DOI).toBe('10.1234/b');
    expect(readSource(doc, id)?.ids).toEqual({ doi: '10.1234/b' });
  });

  it('a journal DOI edit moves the citation and the dedup key together', () => {
    const { doc, id, opened } = lookedUp(
      { type: 'article-journal', title: 'A', DOI: '10.1234/a' },
      { doi: '10.1234/a' },
    );
    saveForm(doc, { ...opened, doi: '10.1234/a2' }, id, opened);
    expect(readSource(doc, id)?.csl.DOI).toBe('10.1234/a2');
    expect(readSource(doc, id)?.ids).toEqual({ doi: '10.1234/a2' });
  });

  it('a title fix drops a short title cut from the old one', () => {
    const { doc, id, opened } = lookedUp({ type: 'book', title: 'Teh Book:A Subtitle', 'title-short': 'Teh Book' });
    saveForm(doc, { ...opened, title: 'The Book:A Subtitle' }, id, opened);
    expect(readSource(doc, id)?.csl).not.toHaveProperty('title-short');
  });

  it('fixing one author keeps the others as stored', () => {
    const vincent = { given: 'Vincent', family: 'Gogh', 'non-dropping-particle': 'van' };
    const { doc, id, opened } = lookedUp({
      type: 'book',
      title: 'L',
      author: [vincent, { given: 'Teho', family: 'Gogh' }],
    });
    saveForm(doc, { ...opened, people: [opened.people[0] as never, p('Theo', 'Gogh')] }, id, opened);
    expect(readSource(doc, id)?.csl.author).toEqual([vincent, { given: 'Theo', family: 'Gogh' }]);
  });

  it('a new kind drops what only the old kind printed, and keeps the access date', () => {
    const { doc, id, opened } = lookedUp({
      type: 'book',
      title: 'B',
      editor: [{ family: 'Ed' }],
      'collection-title': 'Series',
      accessed: { 'date-parts': [[2026, 1, 2]] },
    });
    saveForm(doc, { ...opened, kind: 'motion_picture' }, id, opened);
    const csl = readSource(doc, id)?.csl;
    expect(csl).toMatchObject({ type: 'motion_picture', title: 'B', accessed: { 'date-parts': [[2026, 1, 2]] } });
    expect(csl).not.toHaveProperty('editor');
    expect(csl).not.toHaveProperty('collection-title');
  });

  it('saving an unchanged form writes nothing', () => {
    const { doc, id, opened } = lookedUp(
      { type: 'book', title: 'B', ISBN: '9780140449136' },
      { isbn: ['9780140449136'] },
    );
    let updates = 0;
    doc.on('update', () => updates++);
    saveForm(doc, { ...opened }, id, opened);
    expect(updates).toBe(0);
  });

  it('a draft opened before another tab changed the kind saves whole, identifiers with it', () => {
    const { doc, id, opened } = lookedUp(
      { type: 'article-journal', title: 'A', DOI: '10.1234/a' },
      { doi: '10.1234/a' },
    );
    saveForm(doc, { ...emptyForm('interview'), people: [p('S', 'W')] }, id, opened);
    saveForm(doc, { ...opened, doi: '10.1234/a2' }, id, opened);
    const s = readSource(doc, id);
    expect(s?.csl).toMatchObject({ type: 'article-journal', DOI: '10.1234/a2', title: 'A' });
    expect(s?.ids).toEqual({ doi: '10.1234/a2' });
  });

  it('a failed DOI filled in as a book keeps its DOI', () => {
    const doc = new Y.Doc();
    const id = createSource(doc, {
      csl: { type: 'article-journal' },
      ids: { doi: '10.1353/nope.1' },
      lookup: 'failed',
    });
    const opened = sourceToForm(readSource(doc, id) as never);
    saveForm(doc, { ...opened, kind: 'book', title: 'Found it' }, id, opened);
    expect(readSource(doc, id)?.csl).toMatchObject({ type: 'book', DOI: '10.1353/nope.1' });
    expect(readSource(doc, id)?.ids).toEqual({ doi: '10.1353/nope.1' });
  });

  it('the ISBN box takes the ISBN out of a pasted link', () => {
    const csl = formToCsl({ ...emptyForm('book'), title: 'B', isbn: 'https://openlibrary.org/isbn/9780374500016' });
    expect(csl.ISBN).toBe('9780374500016');
  });

  it('a failed URL opens with its address and keeps it as its dedup key', () => {
    const doc = new Y.Doc();
    const url = 'https://www.loc.gov/item/96521350';
    const id = createSource(doc, { csl: { type: 'webpage', URL: url }, ids: { url }, lookup: 'failed' });
    const opened = sourceToForm(readSource(doc, id) as never);
    expect(opened.url).toBe(url);
    saveForm(doc, { ...opened, title: 'Map of Ohio', url: '' }, id, opened);
    expect(readSource(doc, id)?.ids).toEqual({ url });
  });

  it('refuses to edit a kind the form can’t hold', () => {
    const { doc, id } = lookedUp({ type: 'chapter', title: 'C', 'container-title': 'Book' });
    expect(() => saveForm(doc, { ...emptyForm('book'), title: 'C2' }, id, emptyForm('book'))).toThrow();
    expect(readSource(doc, id)?.csl).toMatchObject({ type: 'chapter', 'container-title': 'Book' });
  });

  it('escapes typed text like any ingest path (R4) and shows it unescaped again', () => {
    const doc = new Y.Doc();
    const id = saveForm(doc, {
      ...emptyForm('book'),
      people: [p('Ann', 'Smith & Sons')],
      title: 'Tom & Jerry <3',
      publisher: '<img src=x onerror=alert(1)>Penguin',
    });
    const csl = readSource(doc, id)?.csl;
    expect(csl).toMatchObject({
      title: 'Tom &amp; Jerry &lt;3',
      publisher: 'Penguin',
      author: [{ family: 'Smith &amp; Sons', given: 'Ann' }],
    });
    for (const v of [csl?.title, csl?.publisher]) expect(sanitize(v as string)).toBe(v);
    const f = sourceToForm(readSource(doc, id) as never);
    expect(f).toMatchObject({ title: 'Tom & Jerry <3', people: [p('Ann', 'Smith & Sons')] });
  });

  it('a short title cut through a tag is still clean markup', () => {
    const csl = formToCsl({ ...emptyForm('book'), title: '<i>Gone: </i>Wind' });
    expect(csl['title-short']).toBe('<i>Gone</i>');
  });

  it('keeps the DOI as detected for identity and escapes all of it in CSL', () => {
    for (const doi of ['10.1002/(SICI)1097-4636(199706)35:4<417::AID-JBM1>3.0.CO;2-K', '10.1000/example<part>']) {
      const doc = new Y.Doc();
      const id = saveForm(doc, { ...emptyForm('article-journal'), title: 'T', doi });
      const s = readSource(doc, id);
      expect(s?.ids.doi).toBe(detect(doi)?.value);
      expect(s?.csl.DOI).toBe(sanitize(s?.csl.DOI as string));
      expect(unescapeText(s?.csl.DOI as string)).toBe(detect(doi)?.value);
    }
  });

  it('a day that isn’t a whole number is left out, as a year is', () => {
    const f = { ...emptyForm('interview'), people: [p('Matthew', 'Johnson')], year: '2012', month: '5' };
    expect(formToCsl({ ...f, day: '12th' }).issued).toEqual({ 'date-parts': [[2012, 5]] });
    expect(formToCsl({ ...f, day: '1' }).issued).toEqual({ 'date-parts': [[2012, 5, 1]] });
  });

  it('a single name is a literal', () => {
    expect(formToCsl({ ...emptyForm('book'), people: [p('', 'Aristotle')] }).author).toEqual([
      { literal: 'Aristotle' },
    ]);
  });
});

describe('speaker', () => {
  it('stores the name, the stub and the year as a typed field is stored, and reads back as typed', () => {
    const f = {
      first: ' Booker T. ',
      last: 'Washington',
      title: 'Atlanta Exposition Address & <i>Reply</i>',
      year: '1895',
    };
    const s = speakerFromForm(f);
    expect(s).toEqual({
      name: 'Booker T. Washington',
      original: {
        author: [{ family: 'Washington', given: 'Booker T.' }],
        title: 'Atlanta Exposition Address &amp; <i>Reply</i>',
        issued: { 'date-parts': [[1895]] },
      },
    });
    expect(speakerForm(s)).toEqual({ ...f, first: 'Booker T.' });
    expect(speakerFromForm({ first: 'Pope', last: '', title: '', year: '' })).toBeUndefined();
    expect(speakerFromForm({ first: '', last: 'Pope', title: '', year: '' })).toEqual({
      name: 'Pope',
      original: { author: [{ family: 'Pope' }] },
    });
  });
});
