import Ajv from 'ajv';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { uuidv7 } from './id';
import { noteSchema, projectSchema, questionSchema, sourceSchema } from './schema';
import {
  addBlobRef,
  confirmPages,
  createNote,
  createProject,
  createQuestion,
  createSource,
  deleteQuestion,
  filedUnder,
  fileNote,
  listNotes,
  listQuestions,
  listSources,
  mergeCsl,
  moveNote,
  readNote,
  readProject,
  readQuestion,
  readSource,
  removeBlobRef,
  renameQuestion,
  setCsl,
  setPrimaryQuestion,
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
  // The PDF labels physical page 52 as 47; the student says it's 45.
  const labelled = note(52, '47');
  const typed = note(53, '200');
  confirmPages(doc, sourceId, sha, -7, -5);
  expect(readNote(doc, labelled)?.evidence?.locator?.value).toBe('45');
  expect(readNote(doc, typed)?.evidence?.locator?.value).toBe('200');
});
