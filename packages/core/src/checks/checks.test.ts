import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import q001apa from '../../../fixtures/checks/q001-apa.json';
import q001v1 from '../../../fixtures/checks/q001-v1.json';
import q005 from '../../../fixtures/checks/q005.json';
import { createCiter } from '../cite/render';
import { findByIdentifier } from '../model/dedup';
import type { CslItem } from '../model/types';
import { createNote, createProject, createSource, setCsl, setSourceFields, tombstone } from '../model/ydoc';
import { detect, type Identifier } from '../sources/detect';
import { sanitize, unescapeText } from '../sources/sanitize';
import { applyFix, CHECKFIX, dismiss, type Snapshot, SUGGEST, snapshot } from './engine';
import { CHECKS, check, titleCase } from './rules';
import { confirmedFix, properNouns, sentenceCase } from './sentence';

function project(style: 'mla-9' | 'chicago-17-notes' | 'apa-7' = 'mla-9') {
  const doc = new Y.Doc();
  createProject(doc, { id: 'p', title: 'T', style });
  return doc;
}

const jstorBook = { type: 'book', title: 'Land of Hope', publisher: 'JSTOR', issued: { 'date-parts': [[1989]] } };

it('lists the suggest-level checks', () => {
  expect(SUGGEST).toEqual(new Set(CHECKS.filter((c) => c.level === 'suggest').map((c) => c.code)));
});

describe('dismissal (R11)', () => {
  it('hides a finding until its target changes', () => {
    const doc = project();
    const id = createSource(doc, {
      csl: { type: 'book', title: 'Never Let Me Go', issued: { 'date-parts': [[2005]] } },
    });
    const [f] = check(snapshot(doc));
    expect(f).toMatchObject({ code: 'Q001', targetId: id, field: 'publisher' });

    dismiss(doc, snapshot(doc), f as NonNullable<typeof f>);
    expect(check(snapshot(doc))).toEqual([]);

    setCsl(doc, id, 'title', 'Never Let Me Go: A Novel', 'typed');
    expect(check(snapshot(doc))).toMatchObject([{ code: 'Q001', targetId: id, field: 'publisher' }]);
  });

  it('works for a note: dismiss Q002, edit the quote, it returns', () => {
    const doc = project();
    const sourceId = createSource(doc, { csl: jstorBook });
    const noteId = createNote(doc, { sourceId, evidence: { quote: 'a defenceless people', selectors: [] } });
    const q002 = () => check(snapshot(doc)).filter((f) => f.code === 'Q002');
    dismiss(doc, snapshot(doc), q002()[0] as NonNullable<ReturnType<typeof q002>[0]>);
    expect(q002()).toEqual([]);
    doc.transact(() => {
      const n = doc.getMap<Y.Map<unknown>>('notes').get(noteId) as Y.Map<unknown>;
      n.set('evidence', { quote: 'suddenly made free', selectors: [] });
    });
    expect(q002()).toMatchObject([{ targetId: noteId }]);
  });
});

it('Q002 asks for a locator only from a source that has pages or a running time', () => {
  const doc = project();
  const quoteFrom = (csl: object) => {
    const sourceId = createSource(doc, { csl: { title: 'T', ...csl } as never });
    return createNote(doc, { sourceId, evidence: { quote: 'words', selectors: [] } });
  };
  const flagged = [
    quoteFrom({ type: 'book' }),
    quoteFrom({ type: 'article-journal', URL: 'https://www.jstor.org/stable/1', page: '69-88' }),
    quoteFrom({ type: 'article-newspaper' }),
    quoteFrom({ type: 'motion_picture', URL: 'https://youtu.be/x' }),
    quoteFrom({ type: 'interview', medium: 'audio', dimensions: '35:25' }),
  ];
  quoteFrom({ type: 'webpage', URL: 'https://example.org/a' });
  quoteFrom({ type: 'article-newspaper', URL: 'https://example.org/b' });
  quoteFrom({ type: 'graphic' });
  quoteFrom({ type: 'interview' });
  quoteFrom({ type: 'article-journal', DOI: '10.1371/journal.pone.1' });
  const q002 = () =>
    check(snapshot(doc))
      .filter((f) => f.code === 'Q002')
      .map((f) => f.targetId);
  expect(q002()).toEqual(flagged);

  // A web page saved as a PDF and attached has pages.
  const saved = createSource(doc, { csl: { type: 'webpage', title: 'Saved', URL: 'https://example.org/c' } as never });
  (doc.getMap<Y.Map<unknown>>('sources').get(saved) as Y.Map<unknown>).set('blobs', { abc: { sha256: 'abc' } });
  const fromSaved = createNote(doc, { sourceId: saved, evidence: { quote: 'words', selectors: [] } });
  expect(q002()).toEqual([...flagged, fromSaved]);
});

it('Q001 takes a video’s posted date as its date when it has no studio, not a film’s upload date', () => {
  const doc = project('chicago-17-notes');
  const posted = { 'date-parts': [[2019, 3, 8]] };
  createSource(doc, {
    csl: { type: 'motion_picture', title: 'V', URL: 'https://youtu.be/x', 'available-date': posted } as never,
  });
  const film = createSource(doc, {
    csl: { type: 'motion_picture', title: 'F', publisher: 'Fox', 'available-date': posted } as never,
  });
  const unlinked = createSource(doc, {
    csl: { type: 'motion_picture', title: 'U', archive: 'YouTube', 'available-date': posted } as never,
  });
  const q001 = check(snapshot(doc)).filter((f) => f.code === 'Q001');
  expect(q001.map((f) => [f.targetId, f.field])).toEqual([
    [film, 'issued'],
    [unlinked, 'issued'],
  ]);
});

describe('fixes', () => {
  it('Q003 moves the platform to `archive` in one checkfix transaction', () => {
    const doc = project();
    const id = createSource(doc, { csl: jstorBook });
    const f = check(snapshot(doc)).find((x) => x.code === 'Q003');
    expect(f).toMatchObject({ field: 'publisher', detail: 'JSTOR' });

    const origins: unknown[] = [];
    doc.on('afterTransaction', (t) => origins.push(t.origin));
    applyFix(doc, f?.fix ?? []);
    expect(origins).toEqual([CHECKFIX]);

    const s = snapshot(doc).sources[0];
    expect(s?.csl).toMatchObject({ archive: 'JSTOR' });
    expect(s?.csl.publisher).toBeUndefined();
    expect(s?.provenance.archive).toBe('typed');
    // The fix leaves the missing publisher for the student to fill in.
    expect(check(snapshot(doc))).toEqual([{ code: 'Q001', targetId: id, field: 'publisher' }]);
  });

  it('Q003 on an author keeps the real authors', () => {
    const doc = project();
    createSource(doc, {
      csl: { ...jstorBook, publisher: 'Beacon Press', author: [{ literal: 'ProQuest' }, { family: 'Grossman' }] },
    });
    applyFix(doc, check(snapshot(doc)).find((x) => x.code === 'Q003')?.fix ?? []);
    expect(snapshot(doc).sources[0]?.csl).toMatchObject({ author: [{ family: 'Grossman' }], archive: 'ProQuest' });
  });
});

it('checks never write to the snapshot', () => {
  const doc = project('chicago-17-notes');
  const a = createSource(doc, { csl: jstorBook, ids: { isbn: ['0226309959'] } });
  createSource(doc, { csl: { type: 'book', title: 'Land of hope' }, ids: { isbn: ['9780226309958'] } });
  createNote(doc, { sourceId: a, evidence: { quote: 'q', selectors: [] } });
  const freeze = <T>(o: T): T => {
    if (o && typeof o === 'object') for (const v of Object.values(o)) freeze(v);
    return Object.freeze(o);
  };
  const snap: Snapshot = freeze(snapshot(doc));
  expect(check(snap).map((f) => f.code)).toEqual(expect.arrayContaining(['Q001', 'Q002', 'Q003', 'Q009']));
});

it('Q009 matches a URL across scheme, www, case in the host and a trailing slash', () => {
  const doc = project();
  const a = createSource(doc, {
    csl: { type: 'webpage', title: 'Makeup', URL: 'https://www.si.edu/spotlight/make-up/' },
  });
  const b = createSource(doc, { csl: { type: 'webpage', title: 'Make-up', URL: 'WWW.SI.EDU/spotlight/make-up' } });
  createSource(doc, { csl: { type: 'webpage', title: 'Hygiene', URL: 'www.si.edu/spotlight/hygiene' } });
  expect(check(snapshot(doc)).filter((f) => f.code === 'Q009')).toEqual([{ code: 'Q009', targetId: b, related: a }]);
});

// Plan V3 exit: Q001 on the I0.4 cases for the v1 kinds. Chicago 18's cases wait for the style (V6).
describe('Q001 for the v1 kinds (I0.4)', () => {
  const STYLE = { mla9: 'mla-9', chicago17: 'chicago-17-notes' } as const;
  const cases = q001v1.cases.filter((c) => c.style in STYLE);
  it.each(cases.map((c) => [c.id, c] as const))('%s', (_, c) => {
    const snap: Snapshot = {
      project: { style: STYLE[c.style as keyof typeof STYLE] } as Snapshot['project'],
      sources: [
        {
          id: c.id,
          order: c.id,
          csl: { ...c.csl, id: c.id } as CslItem,
          provenance: {},
          ids: {},
          blobs: {},
          annotation: '',
          createdAt: '',
          updatedAt: '',
        },
      ],
      notes: [],
      dismissed: {},
    };
    const q001 = check(snap).filter((f) => f.code === 'Q001');
    expect(q001.map((f) => `Q001:${f.field}`)).toEqual(c.expected);
  });
});

// V9: Q001's APA 7 cases (checks/q001-apa.json).
describe('Q001 for APA 7', () => {
  it.each(q001apa.cases.map((c) => [c.id, c] as const))('%s', (_, c) => {
    const snap: Snapshot = {
      project: { style: 'apa-7' } as Snapshot['project'],
      sources: [
        {
          id: c.id,
          order: c.id,
          csl: { ...c.csl, id: c.id } as CslItem,
          provenance: {},
          ids: {},
          blobs: {},
          annotation: '',
          createdAt: '',
          updatedAt: '',
        },
      ],
      notes: [],
      dismissed: {},
    };
    const q001 = check(snap).filter((f) => f.code === 'Q001');
    expect(q001.map((f) => `Q001:${f.field}`)).toEqual(c.expected);
  });
});

// V9: Q005 in APA, on its frozen cases, and the sentence-case conversion with its proper-noun queue (VD7).
describe('APA sentence case', () => {
  const apa = q005.cases.filter((c) => c.style === 'apa7');
  it.each(apa.map((c) => [c.id, c] as const))('%s', (_, c) => {
    const doc = project('apa-7');
    createSource(doc, { csl: c.csl as Omit<CslItem, 'id'>, provenance: { title: c.titleOrigin as 'typed' } });
    const found = check(snapshot(doc)).filter((f) => f.code === 'Q005' || f.code === 'Q011');
    // a looked-up title in title case is Q011's, not Q005's (q005-11)
    const want = c.titleOrigin === 'typed' ? c.expected : [];
    expect(found.filter((f) => f.code === 'Q005').map((f) => `Q005:${f.field}`)).toEqual(want);
    expect(found.some((f) => f.code === 'Q011')).toBe(c.id === 'q005-11');
  });

  it('converts to sentence case and lists every capitalized word that might be a proper noun', () => {
    const title = 'Hollywood Gossip as Public Sphere: Hedda Hopper, Reader-Respondents, and the Red Scare, 1947–65';
    expect(properNouns(title)).toEqual([
      'Hollywood',
      'Gossip',
      'Public',
      'Sphere',
      'Hedda',
      'Hopper',
      'Reader',
      'Respondents',
      'Red',
      'Scare',
    ]);
    expect(sentenceCase(title)).toBe(
      'Hollywood gossip as public sphere: Hedda hopper, reader-respondents, and the red scare, 1947–65',
    );
    expect(sentenceCase(title, ['hopper', 'Red', 'SCARE'])).toBe(
      'Hollywood gossip as public sphere: Hedda Hopper, reader-respondents, and the Red Scare, 1947–65',
    );
  });

  it('keeps an acronym that starts the title or follows a colon, and queues a name there', () => {
    expect(sentenceCase('NASA and the Space Race: A History')).toBe('NASA and the space race: A history');
    expect(sentenceCase('Why Ford Fell: The U.S. and the Cold War')).toBe('Why ford fell: The U.S. and the cold war');
    // a name after a colon keeps its capital by position, and is queued all the same
    expect(properNouns('Cars: Ford Motors')).toEqual(['Cars', 'Ford', 'Motors']);
    expect(sentenceCase('Cars: Ford Motors')).toBe('Cars: Ford motors');
  });

  it('keeps acronyms and lone capitals, and leaves markup alone', () => {
    expect(sentenceCase('The NASA Story of <i>Apollo</i> &amp; I')).toBe('The NASA story of <i>apollo</i> &amp; I');
    expect(sentenceCase('A History of <span class="nocase">US</span> Policy')).toBe(
      'A history of <span class="nocase">US</span> policy',
    );
    expect(properNouns('WAR AND WATER IN THE WEST')).toEqual(['War', 'Water', 'West']);
    expect(sentenceCase('WAR AND WATER IN THE WEST', ['West'])).toBe('War and water in the West');
  });

  it('a fix with the ticked words writes them, and the short title the form cut follows', () => {
    const doc = project('apa-7');
    createSource(doc, {
      csl: { type: 'book', title: 'The Bedford Boys: One American Town', 'title-short': 'The Bedford Boys' },
      provenance: { title: 'typed' },
    });
    const f = check(snapshot(doc)).find((x) => x.code === 'Q005');
    expect(f?.queue).toEqual(['Bedford', 'Boys', 'One', 'American', 'Town']);
    applyFix(doc, confirmedFix(f as NonNullable<typeof f>, ['bedford']));
    const c = snapshot(doc).sources[0]?.csl as CslItem;
    expect([c.title, c['title-short']]).toEqual(['The Bedford boys: One american town', 'The Bedford boys']);
    expect(check(snapshot(doc)).some((x) => x.code === 'Q005')).toBe(false);
  });
});

describe('Q001 for an APA interview', () => {
  const found = (csl: object) => {
    const doc = project('apa-7');
    createSource(doc, {
      csl: { type: 'interview', author: [{ family: 'Terkel' }], issued: { 'date-parts': [[1970]] }, ...csl },
    });
    return check(snapshot(doc))
      .filter((f) => f.code === 'Q001')
      .map((f) => f.field);
  };
  it('asks a published interview for where it ran, and not one the student did', () => {
    expect(found({})).toEqual(['container-title']);
    expect(found({ interviewer: [{ family: 'Rose' }] })).toEqual(['container-title']);
    expect(found({ 'container-title': 'WFMT Radio' })).toEqual([]);
    expect(found({ URL: 'https://example.org/a' })).toEqual([]);
    expect(found({ interviewer: [{ literal: 'author' }] })).toEqual([]);
  });
});

describe('V7 checks', () => {
  it('Q005’s fix gives title case back', () => {
    expect(titleCase("THE BEDFORD BOYS: ONE AMERICAN TOWN'S ULTIMATE D-DAY SACRIFICE")).toBe(
      "The Bedford Boys: One American Town's Ultimate D-Day Sacrifice",
    );
    expect(titleCase('never let me go')).toBe('Never Let Me Go');
    expect(titleCase('FOOT-BINDING')).toBe('Foot-Binding');
    expect(titleCase('a room of one’s own: an essay in')).toBe('A Room of One’s Own: An Essay In');
    // stored markup: an escaped ampersand and a tag stay as they are; a year keeps its lowercase s
    expect(titleCase('WAR &amp; PEACE IN THE 1960s')).toBe('War &amp; Peace in the 1960s');
    expect(titleCase('<i>WALDEN</i> AND ITS READERS')).toBe('<i>Walden</i> and Its Readers');
  });

  it('Q005 reads a stored title’s words, not its markup, and recases a short title cut from it', () => {
    const doc = project('chicago-17-notes');
    const id = createSource(doc, {
      csl: {
        type: 'book',
        author: [{ family: 'Stone' }],
        title: 'WAR &amp; WATER: AN ACCOUNT',
        'title-short': 'WAR &amp; WATER',
        publisher: 'P',
        'publisher-place': 'Boston',
        issued: { 'date-parts': [[2001]] },
      },
      provenance: { title: 'typed' },
    });
    const f = check(snapshot(doc)).find((x) => x.code === 'Q005');
    expect(f?.reason).toBe('caps');
    applyFix(doc, f?.fix ?? []);
    const citer = createCiter('chicago-17-notes');
    citer.setItems([snapshot(doc).sources[0]?.csl as CslItem]);
    const short = citer.render(id, 'noteShort');
    expect(short.ok && short.value.text).toBe('Stone, War & Water.');
  });

  it('Q005 leaves a short title the student typed, follows a one-word cut, and keeps a nocase span', () => {
    const fixed = (csl: object) => {
      const doc = project('chicago-17-notes');
      createSource(doc, { csl: { type: 'book', ...csl }, provenance: { title: 'typed' } });
      applyFix(doc, check(snapshot(doc)).find((x) => x.code === 'Q005')?.fix ?? []);
      const c = snapshot(doc).sources[0]?.csl as CslItem;
      return [c.title, c['title-short']];
    };
    expect(fixed({ title: 'WAR OVER WATER: AN ACCOUNT', 'title-short': 'WWII FIELD NOTES' })).toEqual([
      'War over Water: An Account',
      'WWII FIELD NOTES',
    ]);
    expect(fixed({ title: 'WALDEN: AN ACCOUNT', 'title-short': 'WALDEN' })).toEqual(['Walden: An Account', 'Walden']);
    expect(fixed({ title: '<span class="nocase">US</span> HISTORY IN TEN OBJECTS' })[0]).toBe(
      '<span class="nocase">US</span> History in Ten Objects',
    );
  });

  it('Q005 flags only a typed title', () => {
    const doc = project();
    const typed = createSource(doc, {
      csl: { type: 'book', title: 'NEVER LET ME GO' },
      provenance: { title: 'typed' },
    });
    createSource(doc, { csl: { type: 'book', title: 'NEVER LET ME GO' }, provenance: { title: 'crossref' } });
    expect(check(snapshot(doc)).filter((f) => f.code === 'Q005')).toMatchObject([{ targetId: typed, reason: 'caps' }]);
  });

  it('Q008’s fix makes both styles print the DOI in place of the link', () => {
    const doc = project();
    const id = createSource(doc, {
      csl: {
        type: 'article-journal',
        author: [{ family: 'Bradfield', given: 'Owen M.' }],
        title: 'Hearing Parents’ Voices',
        'container-title': 'Journal of Bioethical Inquiry',
        issued: { 'date-parts': [[2022]] },
        URL: 'https://link.springer.com/article/10.1007/s11673-021-10154-8',
      },
    });
    const f = check(snapshot(doc)).find((x) => x.code === 'Q008');
    expect(f).toMatchObject({ detail: '10.1007/s11673-021-10154-8' });
    applyFix(doc, f?.fix ?? []);
    const csl = snapshot(doc).sources[0]?.csl as CslItem;
    for (const style of ['mla-9', 'chicago-17-notes'] as const) {
      const citer = createCiter(style);
      citer.setItems([csl]);
      const out = citer.render(id, 'bibliography');
      expect(out.ok && out.value.text).toContain('doi.org/10.1007/s11673-021-10154-8');
      expect(out.ok && out.value.text).not.toContain('springer');
    }
  });

  it('Q008’s fix stores the DOI as the source’s key, so a paste of it finds the source', () => {
    const doc = project();
    const id = createSource(doc, {
      csl: { type: 'article-journal', title: 'T', URL: 'https://onlinelibrary.wiley.com/doi/10.2307/3528774' },
      ids: { url: 'https://onlinelibrary.wiley.com/doi/10.2307/3528774' },
    });
    applyFix(doc, check(snapshot(doc)).find((x) => x.code === 'Q008')?.fix ?? []);
    expect(snapshot(doc).sources[0]?.ids).toEqual({
      url: 'https://onlinelibrary.wiley.com/doi/10.2307/3528774',
      doi: '10.2307/3528774',
    });
    expect(findByIdentifier(doc, { kind: 'doi', value: '10.2307/3528774' })).toBe(id);
  });

  it('a link to a DOI with encoded brackets, pasted after Q008’s fix, finds the source', () => {
    const doc = project();
    const id = createSource(doc, {
      csl: { type: 'article-journal', title: 'T', URL: 'https://example.org/doi/10.1000/example%28part%29' },
    });
    applyFix(doc, check(snapshot(doc)).find((x) => x.code === 'Q008')?.fix ?? []);
    expect(findByIdentifier(doc, detect('https://doi.org/10.1000/example%28part%29') as Identifier)).toBe(id);
  });

  it('Q008 reads the DOI whole: a bracket of its own, an encoded slash; a file’s extension gets no fix', () => {
    const doi = (URL: string) => {
      const doc = project();
      createSource(doc, { csl: { type: 'article-journal', title: 'T', URL } });
      const f = check(snapshot(doc)).find((x) => x.code === 'Q008');
      return f && (f.fix?.[0]?.value ?? 'no fix');
    };
    expect(doi('https://example.org/doi/10.1000/suffix(2)')).toBe('10.1000/suffix(2)');
    expect(doi('https://example.org/article?doi=10.1000%2Fabc123.')).toBe('10.1000/abc123');
    expect(doi('https://link.springer.com/content/pdf/10.1007/s11673-021-10154-8.pdf')).toBe('no fix');
    // an encoded & or ? is the DOI's own; a bare & ends the query value
    expect(doi('https://example.org/doi/10.1234/alpha%26beta')).toBe('10.1234/alpha&amp;beta');
    expect(doi('https://example.org/a?doi=10.1234%2Falpha%3Fbeta&x=1')).toBe('10.1234/alpha?beta');
  });

  it('Q008 stores a DOI with angle brackets escaped for CSL and plain as its key, as the form does', () => {
    const sici = '10.1002/(SICI)1097-4636(199706)35:4<417::AID-JBM1>3.0.CO;2-K';
    const doc = project();
    createSource(doc, {
      csl: { type: 'article-journal', title: 'T', URL: `https://example.org/doi/${encodeURIComponent(sici)}` },
    });
    applyFix(doc, check(snapshot(doc)).find((x) => x.code === 'Q008')?.fix ?? []);
    const s = snapshot(doc).sources[0];
    expect(s?.csl.DOI).toBe(sanitize(s?.csl.DOI as string));
    expect(unescapeText(s?.csl.DOI as string)).toBe(sici);
    expect(s?.ids.doi).toBe(sici);
  });

  it('Q008 offers no fix for a DOI it can’t tell from the path after it', () => {
    const doc = project();
    createSource(doc, {
      csl: {
        type: 'entry-encyclopedia',
        title: 'T',
        URL: 'https://oxfordre.com/view/10.1093/acrefore/9780190201098.001.0001/acrefore-9780190201098-e-78',
      },
    });
    const f = check(snapshot(doc)).find((x) => x.code === 'Q008');
    expect(f).toBeDefined();
    expect(f?.fix).toBeUndefined();
  });

  it('Q004 reads curly marks, and stays quiet without the page’s text', () => {
    const doc = project();
    const sourceId = createSource(doc, { csl: jstorBook });
    const page = 'He wrote, “words of another man,” and went on.';
    const start = page.indexOf('words');
    const noteId = createNote(doc, {
      sourceId,
      evidence: {
        quote: 'words of another man',
        blob: 'sha',
        selectors: [
          { type: 'PageSelector', page: 3, extractor: 1 },
          { type: 'TextPositionSelector', start, end: start + 'words of another man'.length },
        ],
      },
    });
    const q004 = (pages?: Record<string, string>) =>
      check({ ...snapshot(doc), ...(pages && { pages }) }).filter((f) => f.code === 'Q004');
    expect(q004({ 'sha:1:3': page })).toMatchObject([{ targetId: noteId }]);
    expect(q004()).toEqual([]);
    expect(q004({ 'sha:1:3': page.replace('“', '') })).toEqual([]);
  });

  it('Q004 stays quiet for a passage that runs past the quotation’s end, even before another one', () => {
    const doc = project();
    const sourceId = createSource(doc, { csl: jstorBook });
    const page = 'She wrote, “the first words,” and then the author added this. “Another quote” followed.';
    const quote = 'the first words,” and then the author added this.';
    const start = page.indexOf(quote);
    createNote(doc, {
      sourceId,
      evidence: {
        quote,
        blob: 'sha',
        selectors: [
          { type: 'PageSelector', page: 1, extractor: 1 },
          { type: 'TextPositionSelector', start, end: start + quote.length },
        ],
      },
    });
    expect(check({ ...snapshot(doc), pages: { 'sha:1:1': page } }).filter((f) => f.code === 'Q004')).toEqual([]);
  });

  it('Q004 looks past a quotation inside the quotation for the one that encloses the passage', () => {
    const doc = project();
    const sourceId = createSource(doc, { csl: jstorBook });
    const page = 'She wrote, “We heard "stop" and took cover,” and left.';
    const quote = 'We heard "stop" and took cover,';
    const start = page.indexOf(quote);
    createNote(doc, {
      sourceId,
      evidence: {
        quote,
        blob: 'sha',
        selectors: [
          { type: 'PageSelector', page: 1, extractor: 1 },
          { type: 'TextPositionSelector', start, end: start + quote.length },
        ],
      },
    });
    expect(check({ ...snapshot(doc), pages: { 'sha:1:1': page } }).filter((f) => f.code === 'Q004')).toHaveLength(1);
  });

  it('Q009 matches resolver links that differ by a fragment or a trailing slash', () => {
    const doc = project();
    createSource(doc, { csl: { type: 'article-journal', title: 'One', URL: 'https://www.doi.org/10.1/x#citation' } });
    const b = createSource(doc, { csl: { type: 'article-journal', title: 'Two', URL: 'https://www.doi.org/10.1/x/' } });
    createSource(doc, {
      csl: { type: 'article-journal', title: 'Three', URL: 'https://www.doi.org/10.2/y/?source=s' },
    });
    const d = createSource(doc, {
      csl: { type: 'article-journal', title: 'Four', URL: 'https://www.doi.org/10.2/y?source=s' },
    });
    expect(check(snapshot(doc)).filter((f) => f.code === 'Q009')).toMatchObject([{ targetId: b }, { targetId: d }]);
  });

  it('Q010 asks an NHD project for each role, not a collection’s items', () => {
    const doc = project('chicago-17-notes');
    doc.getMap('meta').set('nhd', { requiredTerms: [] });
    const maps = createSource(doc, { csl: { type: 'collection', title: 'Maps' } });
    setSourceFields(doc, createSource(doc, { csl: { type: 'map', title: 'Liberia' } }), { collectionId: maps });
    const q010 = () =>
      check(snapshot(doc))
        .filter((f) => f.code === 'Q010')
        .map((f) => f.targetId);
    expect(q010()).toEqual([maps]);
    setSourceFields(doc, maps, { role: 'primary' });
    expect(q010()).toEqual([]);
    // the collection deleted: its item is listed on its own and needs a role of its own
    const item = snapshot(doc).sources.find((s) => s.id !== maps)?.id;
    tombstone(doc, 'source', maps);
    expect(q010()).toEqual([item]);
  });

  it('Q010 asks an item whose collection became another kind of source, as the list then lists it', () => {
    const doc = project('chicago-17-notes');
    doc.getMap('meta').set('nhd', { requiredTerms: [] });
    const maps = createSource(doc, { csl: { type: 'collection', title: 'Maps' } });
    const item = createSource(doc, { csl: { type: 'map', title: 'Liberia' } });
    setSourceFields(doc, item, { collectionId: maps });
    setSourceFields(doc, maps, { role: 'primary' });
    setCsl(doc, maps, 'type', 'book', 'typed');
    expect(check(snapshot(doc)).filter((f) => f.code === 'Q010')).toMatchObject([{ targetId: item }]);
  });
});
