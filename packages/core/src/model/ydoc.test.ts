import Ajv from 'ajv';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { uuidv7 } from './id';
import { noteSchema, projectSchema, questionSchema, sourceSchema } from './schema';
import {
  addBlobRef,
  bibliographyOptions,
  climb,
  column,
  columns,
  confirmPages,
  createNote,
  createProject,
  createQuestion,
  createSource,
  deleteQuestion,
  editAnnotation,
  editThinking,
  filedUnder,
  fileNote,
  inBibliography,
  ladder,
  listCopies,
  listNotes,
  listQuestions,
  listSources,
  mergeCsl,
  moveNote,
  placeNote,
  readNote,
  readProject,
  readQuestion,
  readSource,
  rememberCopy,
  removeBlobRef,
  renameQuestion,
  replaceBlobRef,
  setAnnotation,
  setBibliographyOptions,
  setCsl,
  setNhd,
  setPrimaryQuestion,
  setSourceFields,
  setSpeaker,
  tombstone,
  unfileNote,
} from './ydoc';

// Two replicas that diverge, then exchange only what the other lacks.
function pair() {
  const a = new Y.Doc();
  const b = new Y.Doc();
  const sync = () => {
    const toB = Y.encodeStateAsUpdate(a, Y.encodeStateVector(b));
    const toA = Y.encodeStateAsUpdate(b, Y.encodeStateVector(a));
    Y.applyUpdate(b, toB);
    Y.applyUpdate(a, toA);
  };
  return { a, b, sync };
}

const book = { type: 'book', title: 'The souls of Black folk' };

describe('two docs', () => {
  it('keeps concurrent edits to different CSL fields', () => {
    const { a, b, sync } = pair();
    const id = createSource(a, { csl: book });
    sync();
    setCsl(a, id, 'publisher', 'A. C. McClurg', 'typed');
    setCsl(b, id, 'issued', { 'date-parts': [[1903]] }, 'typed');
    sync();
    for (const d of [a, b]) {
      const s = readSource(d, id);
      expect(s?.csl.publisher).toBe('A. C. McClurg');
      expect(s?.csl.issued).toEqual({ 'date-parts': [[1903]] });
      expect(s?.provenance).toEqual({ publisher: 'typed', issued: 'typed' });
    }
  });

  it('writes nothing when both sides upcast an old record on read', () => {
    const { a, b, sync } = pair();
    const id = createSource(a, { csl: book });
    // A record from an older writer: no ids, no blobs.
    a.transact(() => {
      const m = a.getMap<Y.Map<unknown>>('sources').get(id);
      m?.delete('ids');
      m?.delete('blobs');
    });
    sync();
    let updates = 0;
    a.on('update', () => updates++);
    b.on('update', () => updates++);
    for (const d of [a, b]) {
      expect(readSource(d, id)).toMatchObject({ ids: {}, blobs: {} });
      listSources(d);
    }
    sync();
    expect(updates).toBe(0);
    expect(a.getMap<Y.Map<unknown>>('sources').get(id)?.has('ids')).toBe(false);
  });

  it('keeps both a delete and a concurrent edit', () => {
    const { a, b, sync } = pair();
    const id = createSource(a, { csl: book });
    const noteId = createNote(a, { sourceId: id, thinking: { kind: 'idea', text: 'start', blind: false } });
    sync();
    tombstone(a, 'source', id);
    tombstone(a, 'note', noteId);
    setCsl(b, id, 'publisher', 'A. C. McClurg', 'typed');
    const text = b.getMap<Y.Map<unknown>>('notes').get(noteId)?.get('thinkingText');
    expect(text).toBeInstanceOf(Y.Text);
    (text as Y.Text).insert(5, ' here');
    sync();
    for (const d of [a, b]) {
      expect(readSource(d, id)?.deletedAt).toBeTruthy();
      expect(readSource(d, id)?.csl.publisher).toBe('A. C. McClurg');
      expect(readNote(d, noteId)?.thinking?.text).toBe('start here');
      expect(listSources(d)).toEqual([]);
    }
  });

  it('keeps both blobs attached at once on different replicas', () => {
    const { a, b, sync } = pair();
    const id = createSource(a, { csl: book });
    sync();
    const ref = (c: string) => ({ sha256: c.repeat(64), mime: 'application/pdf', bytes: 10, name: `${c}.pdf` });
    addBlobRef(a, id, ref('a'));
    addBlobRef(b, id, ref('b'));
    sync();
    expect(Object.keys(readSource(b, id)?.blobs ?? {}).sort()).toEqual(['a'.repeat(64), 'b'.repeat(64)]);
  });
});

describe('records', () => {
  it('refuses to overwrite a key that holds a Y type', () => {
    const doc = new Y.Doc();
    const id = createSource(doc, { csl: book });
    expect(() => setCsl(doc, id, 'id', 'x', 'typed')).toThrow();
    const m = doc.getMap<Y.Map<unknown>>('sources').get(id) as Y.Map<unknown>;
    expect(m.get('csl')).toBeInstanceOf(Y.Map);
  });

  it('lists notes in creation (UUIDv7) order', () => {
    const doc = new Y.Doc();
    const id = createSource(doc, { csl: book });
    const ids = [1, 2, 3].map(() => createNote(doc, { sourceId: id }));
    expect(listNotes(doc, id).map((n) => n.id)).toEqual(ids);
    const burst = Array.from({ length: 5000 }, () => uuidv7());
    expect([...burst].sort()).toEqual(burst);
  });

  it('lists one source\u2019s notes as the project\u2019s notes narrowed to it, as filed, deleted ones left out', () => {
    const doc = new Y.Doc();
    const [a, b] = [createSource(doc, { csl: book }), createSource(doc, { csl: book })] as [string, string];
    const q1 = createQuestion(doc, 'Why?');
    const q2 = createQuestion(doc, 'How?');
    const made = [a, b, a, b, a].map((sourceId) => createNote(doc, { sourceId }));
    fileNote(doc, made[0] as string, q1);
    fileNote(doc, made[0] as string, q2);
    fileNote(doc, made[2] as string, q2);
    tombstone(doc, 'note', made[4] as string);
    deleteQuestion(doc, q2);
    expect(listNotes(doc).map((n) => n.id)).toEqual(made.slice(0, 4));
    for (const id of [a, b]) expect(listNotes(doc, id)).toEqual(listNotes(doc).filter((n) => n.sourceId === id));
    expect(Object.keys(listNotes(doc, a)[0]?.questions ?? {}).sort()).toEqual([q1, q2].sort());
    expect(filedUnder(doc, listNotes(doc, a)[0] as never)).toEqual([q1]);
  });

  it('reads records that match the JSON Schema', () => {
    const ajv = new Ajv({ allErrors: true });
    const doc = new Y.Doc();
    createProject(doc, { id: uuidv7(), title: 'NHD 2027', style: 'chicago-17-notes' });
    const id = createSource(doc, { csl: book, ids: { isbn: ['9780226309958'] } });
    const noteId = createNote(doc, {
      sourceId: id,
      evidence: {
        quote: 'the problem of the color-line',
        selectors: [
          { type: 'TextQuoteSelector', exact: 'the problem of the color-line', prefix: '', suffix: '' },
          { type: 'PageSelector', page: 9, extractor: 1 },
        ],
      },
    });
    expect(ajv.validate(projectSchema, readProject(doc)), ajv.errorsText()).toBe(true);
    expect(ajv.validate(sourceSchema, readSource(doc, id)), ajv.errorsText()).toBe(true);
    expect(ajv.validate(noteSchema, readNote(doc, noteId)), ajv.errorsText()).toBe(true);
    const q = createQuestion(doc, 'Why did salt get iodized?');
    fileNote(doc, noteId, q);
    expect(ajv.validate(noteSchema, readNote(doc, noteId)), ajv.errorsText()).toBe(true);
    expect(ajv.validate(questionSchema, readQuestion(doc, q)), ajv.errorsText()).toBe(true);
  });

  it('reads a record with no order as ordered by its id, and sorts by order', () => {
    const doc = new Y.Doc();
    const [a, b] = [createSource(doc, { csl: book }), createSource(doc, { csl: book })];
    expect(readSource(doc, a)?.order).toBe(a);
    expect(doc.getMap<Y.Map<unknown>>('sources').get(a)?.has('order')).toBe(false); // read-only upcast
    doc.getMap<Y.Map<unknown>>('sources').get(a)?.set('order', `${b}z`);
    expect(listSources(doc).map((s) => s.id)).toEqual([b, a]);
  });
});

describe('questions', () => {
  it('holds up to 8, each on the lowest free colour slot', () => {
    const doc = new Y.Doc();
    const ids = Array.from({ length: 8 }, (_, i) => createQuestion(doc, `Q${i + 1}`));
    expect(listQuestions(doc).map((q) => q.colour)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(() => createQuestion(doc, 'one too many')).toThrow();
    deleteQuestion(doc, ids[1] as string);
    const again = createQuestion(doc, 'takes slot 2');
    expect(readQuestion(doc, again)?.colour).toBe(2);
    renameQuestion(doc, again, 'renamed');
    expect(listQuestions(doc).map((q) => q.text)).toEqual(['Q1', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'Q8', 'renamed']);
  });

  it('files and unfiles a note, and keeps its primary question one it is filed under', () => {
    const doc = new Y.Doc();
    const note = createNote(doc, { sourceId: createSource(doc, { csl: book }) });
    const [q1, q2, q3] = ['a', 'b', 'c'].map((t) => createQuestion(doc, t)) as [string, string, string];
    fileNote(doc, note, q1);
    fileNote(doc, note, q2);
    fileNote(doc, note, q3);
    expect(readNote(doc, note)?.primaryQuestionId).toBe(q1);
    setPrimaryQuestion(doc, note, q3);
    unfileNote(doc, note, q3);
    expect(readNote(doc, note)?.primaryQuestionId).toBe(q1); // the earliest filed of those left
    unfileNote(doc, note, q1);
    expect(readNote(doc, note)?.primaryQuestionId).toBe(q2);
    expect(() => setPrimaryQuestion(doc, note, q1)).toThrow();
    deleteQuestion(doc, q2);
    expect(filedUnder(doc, readNote(doc, note) as never)).toEqual([]); // filed only under a deleted one: Unsorted
    expect(readNote(doc, note)?.primaryQuestionId).toBeUndefined();
    expect(() => fileNote(doc, note, q2)).toThrow();
    expect(() => fileNote(doc, note, uuidv7())).toThrow();
    unfileNote(doc, note, q2);
    expect(readNote(doc, note)).toMatchObject({ questions: {} });
  });

  it('a deleted question hands primary to the earliest live one, and is never picked again', () => {
    const doc = new Y.Doc();
    const note = createNote(doc, { sourceId: createSource(doc, { csl: book }) });
    const [q1, q2, q3] = ['a', 'b', 'c'].map((t) => createQuestion(doc, t)) as [string, string, string];
    for (const q of [q1, q2, q3]) fileNote(doc, note, q);
    deleteQuestion(doc, q2);
    expect(readNote(doc, note)?.primaryQuestionId).toBe(q1); // not its primary: untouched
    expect(() => setPrimaryQuestion(doc, note, q2)).toThrow();
    deleteQuestion(doc, q1);
    expect(readNote(doc, note)?.primaryQuestionId).toBe(q3); // q2 was filed earlier but is deleted
    unfileNote(doc, note, q3);
    expect(readNote(doc, note)?.primaryQuestionId).toBeUndefined(); // only deleted ones left
  });
  it('two filings in the same millisecond hand primary on by question id', () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 10) });
    try {
      const doc = new Y.Doc();
      const note = createNote(doc, { sourceId: createSource(doc, { csl: book }) });
      const [q1, q2, q3] = ['a', 'b', 'c'].map((t) => createQuestion(doc, t)).sort() as [string, string, string];
      for (const q of [q1, q3, q2]) fileNote(doc, note, q);
      deleteQuestion(doc, q1);
      expect(readNote(doc, note)?.primaryQuestionId).toBe(q2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('question rules', () => {
  it('two devices adding a question at once land on different colours, the later one moving', () => {
    const { a, b, sync } = pair();
    const first = createQuestion(a, 'a');
    sync();
    const later = createQuestion(b, 'from b');
    const early = createQuestion(a, 'from a'); // created after b's, so it reads as the later one
    sync();
    for (const doc of [a, b]) {
      expect(readQuestion(doc, first)?.colour).toBe(1);
      expect(readQuestion(doc, later)?.colour).toBe(2);
      expect(readQuestion(doc, early)?.colour).toBe(3);
    }
  });

  it('a ninth question from two devices has no colour and takes no filing, until one is deleted', () => {
    const { a, b, sync } = pair();
    const ids = Array.from({ length: 7 }, (_, i) => createQuestion(a, `Q${i + 1}`));
    const note = createNote(a, { sourceId: createSource(a, { csl: book }) });
    sync();
    const eighth = createQuestion(a, 'from a');
    const ninth = createQuestion(b, 'from b');
    sync();
    const over = [eighth, ninth].map((q) => readQuestion(a, q)).find((q) => q?.colour === 0);
    expect(listQuestions(a)).toHaveLength(8);
    expect(() => fileNote(a, note, over?.id as string)).toThrow();
    deleteQuestion(a, ids[0] as string);
    expect(readQuestion(a, over?.id as string)?.colour).toBe(1);
  });

  it('restoring a deleted question brings back its filings and the primary', () => {
    const doc = new Y.Doc();
    const note = createNote(doc, { sourceId: createSource(doc, { csl: book }) });
    const [q1, q2] = ['a', 'b'].map((t) => createQuestion(doc, t)) as [string, string];
    fileNote(doc, note, q1);
    fileNote(doc, note, q2);
    setPrimaryQuestion(doc, note, q2);
    deleteQuestion(doc, q2);
    expect(readNote(doc, note)?.primaryQuestionId).toBe(q1);
    questionsMap(doc).get(q2)?.delete('deletedAt');
    expect(readNote(doc, note)?.primaryQuestionId).toBe(q2);
    expect(column(doc, q2).map((n) => n.id)).toEqual([note]);
  });
});

const questionsMap = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('questions');

describe('the board', () => {
  it('files a note at the end of a column, moves it within and between columns, and back to Unsorted', () => {
    const doc = new Y.Doc();
    const src = createSource(doc, { csl: book });
    const [n1, n2, n3] = [1, 2, 3].map(() => createNote(doc, { sourceId: src })) as [string, string, string];
    const [q1, q2] = ['a', 'b'].map((t) => createQuestion(doc, t)) as [string, string];
    const ids = (q: string | null) => column(doc, q).map((n) => n.id);
    expect(ids(null)).toEqual([n1, n2, n3]);
    placeNote(doc, n3, null, null, 0);
    expect(ids(null)).toEqual([n3, n1, n2]);
    for (const n of [n1, n2, n3]) fileNote(doc, n, q1);
    expect(ids(q1)).toEqual([n1, n2, n3]);
    expect(ids(null)).toEqual([]);
    placeNote(doc, n3, q1, q1, 0);
    expect(ids(q1)).toEqual([n3, n1, n2]);
    fileNote(doc, n2, q2);
    placeNote(doc, n1, q1, q2, 99); // past the end: the end
    expect([ids(q1), ids(q2)]).toEqual([
      [n3, n2],
      [n2, n1],
    ]);
    placeNote(doc, n2, q1, null, 1);
    expect(filedUnder(doc, readNote(doc, n2) as never)).toEqual([]);
    expect(ids(null)).toEqual([n2]);
  });

  it('gives every column at once as `column` gives each', () => {
    const doc = new Y.Doc();
    const src = createSource(doc, { csl: book });
    const notes = [1, 2, 3, 4, 5].map(() => createNote(doc, { sourceId: src }));
    const [q1, q2, gone] = ['a', 'b', 'c'].map((t) => createQuestion(doc, t)) as [string, string, string];
    fileNote(doc, notes[0] as string, q1);
    fileNote(doc, notes[1] as string, q1);
    fileNote(doc, notes[1] as string, q2);
    fileNote(doc, notes[2] as string, gone);
    placeNote(doc, notes[1] as string, q1, q1, 0);
    deleteQuestion(doc, gone);
    const all = columns(doc);
    const ids = (ns: { id: string }[]) => ns.map((n) => n.id);
    expect(ids(all.unsorted)).toEqual(ids(column(doc, null)));
    expect(ids(all.unsorted)).toContain(notes[2]);
    expect([...all.byQuestion.keys()]).toEqual([q1, q2]);
    for (const q of [q1, q2]) expect(ids(all.byQuestion.get(q) ?? [])).toEqual(ids(column(doc, q)));
  });

  it('keeps every version of the ladder, and a quote’s speaker', () => {
    const doc = new Y.Doc();
    climb(doc, { kind: 'topic', text: 'Iodized salt' });
    const q = createQuestion(doc, 'Why Michigan?');
    renameQuestion(doc, q, 'Why did Michigan act first?');
    climb(doc, {
      kind: 'thesis',
      claim: 'Michigan acted first',
      reasons: ['goiter belt'],
      significance: 'x',
      final: false,
    });
    expect(ladder(doc).map((s) => s.kind)).toEqual(['topic', 'question', 'question', 'thesis']);
    const note = createNote(doc, { sourceId: createSource(doc, { csl: book }), speaker: { name: 'D. Cowie' } });
    setSpeaker(doc, note, { name: 'David Cowie', original: { author: [{ family: 'Cowie' }], title: 'Address' } });
    expect(readNote(doc, note)?.speaker?.original?.title).toBe('Address');
  });

  it('a ladder step can’t be changed through the object written or read', () => {
    const doc = new Y.Doc();
    const reasons = ['goiter belt'];
    climb(doc, { kind: 'thesis', claim: 'Michigan acted first', reasons, significance: 'x', final: false });
    reasons.push('added later');
    const read = ladder(doc)[0] as { claim: string; reasons: string[] };
    read.claim = 'changed';
    expect(ladder(doc)[0]).toMatchObject({ claim: 'Michigan acted first', reasons: ['goiter belt'] });
  });

  it('a filing from before keeps its place until the note is next placed', () => {
    const doc = new Y.Doc();
    const src = createSource(doc, { csl: book });
    const [n1, n2] = [1, 2].map(() => createNote(doc, { sourceId: src })) as [string, string];
    const q = createQuestion(doc, 'q');
    // Keyed in the filing, n2 first: the opposite of their ids.
    for (const [n, k] of [
      [n1, 'a2'],
      [n2, 'a1'],
    ] as const) {
      fileNote(doc, n, q);
      doc.getMap('orders').delete(`${n} ${q}`);
      const filed = doc.getMap<Y.Map<unknown>>('notes').get(n)?.get('questions') as Y.Map<unknown>;
      filed.set(q, { filedAt: (filed.get(q) as { filedAt: string }).filedAt, order: k });
    }
    expect(column(doc, q).map((n) => n.id)).toEqual([n2, n1]);
    placeNote(doc, n1, q, q, 0);
    expect(column(doc, q).map((n) => n.id)).toEqual([n1, n2]);
  });

  it('placing a note among filings with no key never undoes another device’s unfile', () => {
    const { a, b, sync } = pair();
    const src = createSource(a, { csl: book });
    const [n1, n2, n3] = [1, 2, 3].map(() => createNote(a, { sourceId: src })) as [string, string, string];
    const q = createQuestion(a, 'q');
    fileNote(a, n1, q);
    fileNote(a, n2, q);
    // Filed before V5 gave filings keys: an empty order, and none kept apart.
    for (const n of [n1, n2]) {
      const filed = a.getMap<Y.Map<Y.Map<unknown>>>('notes').get(n)?.get('questions') as Y.Map<unknown>;
      filed.set(q, { order: '', filedAt: (filed.get(q) as { filedAt: string }).filedAt });
      a.getMap('orders').delete(`${n} ${q}`);
    }
    sync();
    placeNote(a, n3, null, q, 0); // gives n1 and n2 keys
    unfileNote(b, n1, q);
    sync();
    for (const doc of [a, b]) expect(column(doc, q).map((n) => n.id)).toEqual([n3, n2]);
  });

  it('a note filed only under a question past the eighth shows in Unsorted, and under it again once a slot opens', () => {
    vi.useFakeTimers({ now: new Date('2026-12-11T10:00:00Z') });
    const { a, b, sync } = pair();
    const ids = Array.from({ length: 7 }, (_, i) => createQuestion(a, `Q${i + 1}`));
    const note = createNote(a, { sourceId: createSource(a, { csl: book }) });
    sync();
    createQuestion(b, 'from b');
    vi.setSystemTime(new Date('2026-12-11T10:00:01Z'));
    const later = createQuestion(a, 'from a'); // the ninth once they meet
    fileNote(a, note, later);
    sync();
    vi.useRealTimers();
    const shown = (doc: Y.Doc) => [column(doc, null).map((n) => n.id), readNote(doc, note)?.primaryQuestionId];
    expect(readQuestion(a, later)?.colour).toBe(0);
    expect(shown(a)).toEqual([[note], undefined]);
    deleteQuestion(a, ids[0] as string);
    expect(shown(a)).toEqual([[], later]);
  });
});

describe('copies', () => {
  it('remembers what each copy gave by style, mode and locator; the latest copy wins', () => {
    const doc = new Y.Doc();
    const id = createSource(doc, { csl: book });
    rememberCopy(doc, { sourceId: id, style: 'mla-9', mode: 'intext', text: '(Hale)' });
    rememberCopy(doc, {
      sourceId: id,
      style: 'mla-9',
      mode: 'intext',
      locator: { label: 'page', value: '4' },
      text: '(Hale 4)',
    });
    rememberCopy(doc, { sourceId: id, style: 'mla-9', mode: 'intext', text: '(Hale, Salt)' });
    rememberCopy(doc, { sourceId: id, style: 'chicago-17-notes', mode: 'noteFull', text: 'Hale, Salt.' });
    expect(listCopies(doc, 'mla-9').map((c) => [c.mode, c.locator, c.text])).toEqual([
      ['intext', undefined, '(Hale, Salt)'],
      ['intext', { label: 'page', value: '4' }, '(Hale 4)'],
    ]);
    expect(listCopies(doc, 'chicago-17-notes')).toHaveLength(1);
    // a note's copy is its own, one per note and mode whatever its page was, since the page is read from the note
    const n1 = { sourceId: id, style: 'mla-9' as const, mode: 'intext', via: 'n1' };
    rememberCopy(doc, { ...n1, locator: { label: 'page', value: '4' }, text: '(P qtd. in Hale 4)' });
    rememberCopy(doc, { ...n1, locator: { label: 'page', value: '104' }, text: '(P qtd. in Hale 104)' });
    expect(listCopies(doc, 'mla-9').map((c) => [c.via, c.locator, c.text])).toEqual([
      [undefined, undefined, '(Hale, Salt)'],
      [undefined, { label: 'page', value: '4' }, '(Hale 4)'],
      ['n1', undefined, '(P qtd. in Hale 104)'],
    ]);
    // keys written with the page before, for the same note: read as one, the latest, and a new copy wins over them
    doc.getMap('copies').set(`${id} mla-9 intext@n2 page 4`, { text: '(Q qtd. in Hale 4)', at: '2026-01-01' });
    doc.getMap('copies').set(`${id} mla-9 intext@n2 page 5`, { text: '(Q qtd. in Hale 5)', at: '2026-01-02' });
    const n2 = () => listCopies(doc, 'mla-9').filter((c) => c.via === 'n2');
    expect(n2().map((c) => [c.locator, c.text])).toEqual([[undefined, '(Q qtd. in Hale 5)']]);
    rememberCopy(doc, { sourceId: id, style: 'mla-9', mode: 'intext', via: 'n2', text: '(Q qtd. in Hale 6)' });
    expect(n2().map((c) => c.text)).toEqual(['(Q qtd. in Hale 6)']);
  });
});

describe('bibliography', () => {
  it('lists a collection, not the items in it, and starts an NHD project annotated and split', () => {
    const doc = new Y.Doc();
    createProject(doc, { id: uuidv7(), title: 'P', style: 'mla-9' });
    const box = createSource(doc, { csl: { type: 'collection', title: 'Papers' } });
    const item = createSource(doc, { csl: book });
    setSourceFields(doc, item, { collectionId: box });
    const loose = createSource(doc, { csl: book });
    expect(inBibliography(listSources(doc)).map((s) => s.id)).toEqual([box, loose]);
    expect(bibliographyOptions(readProject(doc))).toEqual({ annotated: false, split: false });
    expect(bibliographyOptions({ ...readProject(doc), nhd: { requiredTerms: [] } })).toEqual({
      annotated: true,
      split: true,
    });
    setBibliographyOptions(doc, { annotated: true, split: false });
    expect(bibliographyOptions({ ...readProject(doc), nhd: { requiredTerms: [] } })).toEqual({
      annotated: true,
      split: false,
    });
  });

  it('sets and clears the NHD settings', () => {
    const doc = new Y.Doc();
    createProject(doc, { id: uuidv7(), title: 'P', style: 'mla-9' });
    setNhd(doc, { category: 'website', requiredTerms: ['revolution', 'reform'] });
    expect(readProject(doc).nhd).toEqual({ category: 'website', requiredTerms: ['revolution', 'reform'] });
    const ajv = new Ajv({ allErrors: true });
    expect(ajv.validate(projectSchema, readProject(doc)), ajv.errorsText()).toBe(true);
    setNhd(doc, undefined);
    expect(readProject(doc).nhd).toBeUndefined();
  });

  it('an annotation edited on two devices keeps both edits', () => {
    const { a, b, sync } = pair();
    const id = createSource(a, { csl: book });
    setAnnotation(a, id, 'Hale dates the salt to 1924.');
    sync();
    setAnnotation(a, id, 'Ruth Hale dates the salt to 1924.');
    setAnnotation(b, id, 'Hale dates the iodized salt to 1924.');
    sync();
    for (const doc of [a, b]) expect(readSource(doc, id)?.annotation).toBe('Ruth Hale dates the iodized salt to 1924.');
    setAnnotation(a, id, '');
    expect(readSource(a, id)?.annotation).toBe('');
  });

  it('an editor saves only what it changed, so an edit that came in while it was open stays', () => {
    const { a, b, sync } = pair();
    const id = createSource(a, { csl: book });
    setAnnotation(a, id, 'Hale dates the salt to 1924.');
    sync();
    const editor = editAnnotation(a, id);
    setAnnotation(b, id, 'Hale dates the iodized salt to 1924.');
    sync();
    editor.save(a, 'Ruth Hale dates the salt to 1924.');
    sync();
    for (const doc of [a, b]) expect(readSource(doc, id)?.annotation).toBe('Ruth Hale dates the iodized salt to 1924.');
  });

  it('an edit that came in at the end of the changed words, or between two of them, stays', () => {
    const { a, b, sync } = pair();
    const id = createSource(a, { csl: book });
    const merge = (base: string, remote: string, local: string) => {
      setAnnotation(a, id, base);
      sync();
      const editor = editAnnotation(a, id);
      setAnnotation(b, id, remote);
      sync();
      editor.save(a, local);
      sync();
      return [readSource(a, id)?.annotation, readSource(b, id)?.annotation];
    };
    expect(merge('red salt', 'red salt today', 'red pepper')).toEqual(['red pepper today', 'red pepper today']);
    expect(merge('a b c', 'a b new c', 'A b C')).toEqual(['A b new C', 'A b new C']);
    expect(merge('', 'theirs', 'mine')).toEqual(['theirsmine', 'theirsmine']);
  });

  it('an editor saves into the document a takeover reopened, not the one it opened on', () => {
    const { a, b, sync } = pair();
    const id = createSource(a, { csl: book });
    setAnnotation(a, id, 'red salt');
    sync();
    const editor = editAnnotation(a, id);
    editor.save(b, 'red pepper');
    expect([readSource(a, id)?.annotation, readSource(b, id)?.annotation]).toEqual(['red salt', 'red pepper']);
  });

  it('thinking is edited the same way, and its kind and blind flag are set with it', () => {
    const { a, b, sync } = pair();
    const sourceId = createSource(a, { csl: book });
    const id = createNote(a, { sourceId, evidence: { quote: 'Iodized salt came in 1924.', selectors: [] } });
    expect(readNote(a, id)?.thinking).toBeUndefined();
    editThinking(a, id).save(a, 'Salt got iodine', 'paraphrase', true);
    sync();
    const editor = editThinking(a, id);
    editThinking(b, id).save(b, 'Salt got iodine in 1924', 'paraphrase', true);
    sync();
    editor.save(a, 'Table salt got iodine', 'paraphrase', false);
    sync();
    for (const doc of [a, b])
      expect(readNote(doc, id)?.thinking).toEqual({
        kind: 'paraphrase',
        blind: false,
        text: 'Table salt got iodine in 1924',
      });
  });
});

// V5 exit: two devices making random concurrent moves, files, unfiles, question deletes and creates converge with no
// lost note, the same order, no deleted question as primary and no two live questions on one colour.
describe('convergence', () => {
  const op = fc.record({
    side: fc.boolean(),
    kind: fc.constantFrom('move', 'file', 'unfile', 'delete', 'create', 'primary'),
    note: fc.nat(),
    q: fc.nat(),
    to: fc.nat(),
    index: fc.nat(),
  });

  it('two docs converge', () => {
    fc.assert(
      fc.property(fc.array(fc.array(op, { maxLength: 12 }), { minLength: 1, maxLength: 4 }), (rounds) => {
        const { a, b, sync } = pair();
        const src = createSource(a, { csl: book });
        const notes = Array.from({ length: 6 }, () => createNote(a, { sourceId: src }));
        for (const t of ['a', 'b', 'c']) createQuestion(a, t);
        sync();
        for (const round of rounds) {
          for (const o of round) {
            const doc = o.side ? a : b;
            const qs = [...questionsMap(doc).keys()].sort();
            const note = notes[o.note % notes.length] as string;
            const q = qs[o.q % qs.length] as string;
            const to = o.to % 2 ? null : (qs[o.to % qs.length] as string);
            try {
              if (o.kind === 'move') placeNote(doc, note, q, to, o.index % 8);
              if (o.kind === 'file') fileNote(doc, note, q);
              if (o.kind === 'unfile') unfileNote(doc, note, q);
              if (o.kind === 'delete') deleteQuestion(doc, q);
              if (o.kind === 'create') createQuestion(doc, 'new');
              if (o.kind === 'primary') setPrimaryQuestion(doc, note, q);
            } catch {} // a move into a deleted question, a ninth question: refused, as in the app
          }
          sync();
        }
        const view = (doc: Y.Doc) => ({
          columns: [null, ...listQuestions(doc).map((q) => q.id)].map((q) => column(doc, q).map((n) => n.id)),
          notes: listNotes(doc).map((n) => [n.id, n.primaryQuestionId]),
          colours: listQuestions(doc).map((q) => [q.id, q.colour]),
        });
        expect(view(b)).toEqual(view(a));
        const live = listQuestions(a);
        expect(new Set(live.map((q) => q.colour)).size).toBe(live.length);
        expect(
          listNotes(a)
            .map((n) => n.id)
            .sort(),
        ).toEqual([...notes].sort());
        for (const n of listNotes(a)) {
          const filed = filedUnder(a, n);
          if (n.primaryQuestionId) expect(filed).toContain(n.primaryQuestionId);
          else expect(filed).toEqual([]);
          const shownIn = view(a).columns.filter((c) => c.includes(n.id)).length;
          expect(shownIn).toBe(Math.max(1, filed.length)); // Unsorted, or each live question it's filed under
        }
      }),
      { numRuns: 300 },
    );
  });
});

describe('merge', () => {
  it('never overwrites a typed field and lets a better origin win', () => {
    const doc = new Y.Doc();
    const id = createSource(doc, { csl: { type: 'book', title: 'My title' }, provenance: { title: 'typed' } });
    mergeCsl(
      doc,
      id,
      { type: 'book', title: 'The great migration', publisher: 'Knopf' },
      {
        type: 'openlibrary',
        title: 'openlibrary',
        publisher: 'openlibrary',
      },
    );
    mergeCsl(doc, id, { publisher: 'Random House' }, { publisher: 'crossref' });
    mergeCsl(doc, id, { publisher: 'Knopf' }, { publisher: 'openlibrary' });
    expect(readSource(doc, id)?.csl).toMatchObject({ title: 'My title', publisher: 'Random House' });
    expect(readSource(doc, id)?.provenance).toMatchObject({ title: 'typed', publisher: 'crossref' });
  });
});

it('confirming the page numbering moves the pages that came from it, and only those', () => {
  const doc = new Y.Doc();
  const sourceId = createSource(doc, { csl: { type: 'book', title: 'B' }, provenance: {} });
  const sha = 'a'.repeat(64);
  addBlobRef(doc, sourceId, { sha256: sha, mime: 'application/pdf', bytes: 10, name: 'b.pdf' });
  const note = (page: number, value: string) =>
    createNote(doc, {
      sourceId,
      evidence: {
        quote: 'q',
        selectors: [{ type: 'PageSelector', page, extractor: 1 }],
        locator: { label: 'page', value },
        blob: sha,
      },
    });
  const physical = note(14, '14');
  const typed = note(15, 'xii');
  const page = (id: string) => readNote(doc, id)?.evidence?.locator?.value;
  confirmPages(doc, sourceId, sha, -2);
  expect([page(physical), page(typed)]).toEqual(['12', 'xii']);
  expect(readSource(doc, sourceId)?.blobs[sha]?.pageOffset).toBe(-2);
  confirmPages(doc, sourceId, sha, 10);
  expect([page(physical), page(typed)]).toEqual(['24', 'xii']);
});

it('a page typed with a leading zero follows the numbering, and a file attached again keeps it', () => {
  const doc = new Y.Doc();
  const sourceId = createSource(doc, { csl: { type: 'book', title: 'B' }, provenance: {} });
  const sha = 'b'.repeat(64);
  const ref = { sha256: sha, mime: 'application/pdf', bytes: 10, name: 'b.pdf' };
  addBlobRef(doc, sourceId, ref);
  const id = createNote(doc, {
    sourceId,
    evidence: {
      quote: 'q',
      selectors: [{ type: 'PageSelector', page: 2, extractor: 1 }],
      locator: { label: 'page', value: '012' },
      blob: sha,
    },
  });
  confirmPages(doc, sourceId, sha, 10);
  removeBlobRef(doc, sourceId, sha);
  addBlobRef(doc, sourceId, ref);
  expect(readSource(doc, sourceId)?.blobs[sha]?.pageOffset).toBe(10);
  confirmPages(doc, sourceId, sha, 20);
  expect(readNote(doc, id)?.evidence?.locator?.value).toBe('22');
});

it('a re-anchored note that moves page carries a page number that followed the numbering, not a typed one', () => {
  const doc = new Y.Doc();
  const sourceId = createSource(doc, { csl: { type: 'book', title: 'B' }, provenance: {} });
  const sha = 'c'.repeat(64);
  addBlobRef(doc, sourceId, { sha256: sha, mime: 'application/pdf', bytes: 10, name: 'c.pdf', pageOffset: 10 });
  const note = (value: string) =>
    createNote(doc, {
      sourceId,
      evidence: {
        quote: 'q',
        selectors: [{ type: 'PageSelector', page: 1, extractor: 0 }],
        locator: { label: 'page', value },
        blob: sha,
      },
    });
  const followed = note('11');
  const typed = note('xii');
  for (const id of [followed, typed]) moveNote(doc, id, [{ type: 'PageSelector', page: 2, extractor: 1 }]);
  expect(readNote(doc, followed)?.evidence?.locator?.value).toBe('12');
  expect(readNote(doc, typed)?.evidence?.locator?.value).toBe('xii');
  confirmPages(doc, sourceId, sha, 20);
  expect(readNote(doc, followed)?.evidence?.locator?.value).toBe('22');
});

it('a replacement file takes the notes: a page from the old numbering follows the new file, and a typed one stays', () => {
  const doc = new Y.Doc();
  const sourceId = createSource(doc, { csl: { type: 'book', title: 'B' }, provenance: {} });
  const [old, fresh] = ['e'.repeat(64), 'f'.repeat(64)];
  addBlobRef(doc, sourceId, { sha256: old, mime: 'application/pdf', bytes: 10, name: 'e.pdf', pageOffset: 100 });
  addBlobRef(doc, sourceId, { sha256: fresh, mime: 'application/pdf', bytes: 10, name: 'e.pdf' });
  const note = (blob: string, page: number, value: string) =>
    createNote(doc, {
      sourceId,
      evidence: {
        quote: 'q',
        selectors: [{ type: 'PageSelector', page, extractor: 1 }],
        locator: { label: 'page', value },
        blob,
      },
    });
  const followed = note(old, 1, '101');
  const typed = note(old, 1, 'iv');
  const page = (id: string) => readNote(doc, id)?.evidence?.locator?.value;
  replaceBlobRef(doc, sourceId, old, fresh);
  expect([page(followed), page(typed)]).toEqual(['1', 'iv']);
  expect(readNote(doc, followed)?.evidence?.blob).toBe(fresh);
  expect(readSource(doc, sourceId)?.blobs[old]).toBeUndefined();
  // Found on the next page of the new file, then that file's numbering confirmed.
  moveNote(doc, followed, [{ type: 'PageSelector', page: 2, extractor: 1 }]);
  // A quote typed from a scanned page has its page and no text to find.
  const scan = note(fresh, 3, '3');
  confirmPages(doc, sourceId, fresh, 100);
  expect([page(followed), page(typed), page(scan)]).toEqual(['102', 'iv', '103']);
});

it('a first confirm moves the notes that took the suggested numbering', () => {
  const doc = new Y.Doc();
  const sourceId = createSource(doc, { csl: { type: 'book', title: 'B' }, provenance: {} });
  const sha = 'd'.repeat(64);
  addBlobRef(doc, sourceId, { sha256: sha, mime: 'application/pdf', bytes: 10, name: 'd.pdf' });
  const note = (page: number, value: string) =>
    createNote(doc, {
      sourceId,
      evidence: {
        quote: 'q',
        selectors: [{ type: 'PageSelector', page, extractor: 1 }],
        locator: { label: 'page', value },
        blob: sha,
      },
    });
  // The PDF labels physical page 52 as 47 and restarts at 1 on page 53; the student says 52 is 45.
  const labels = Array.from({ length: 60 }, (_, i) => (i + 1 <= 52 ? String(i + 1 - 5) : String(i + 1 - 52)));
  const labelled = note(52, '47');
  const restarted = note(53, '1');
  const typed = note(54, '200');
  confirmPages(doc, sourceId, sha, -7, labels);
  expect(readNote(doc, labelled)?.evidence?.locator?.value).toBe('45');
  expect(readNote(doc, restarted)?.evidence?.locator?.value).toBe('46');
  expect(readNote(doc, typed)?.evidence?.locator?.value).toBe('200');
});
