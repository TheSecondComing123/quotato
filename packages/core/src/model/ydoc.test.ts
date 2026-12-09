import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { uuidv7 } from './id';
import { noteSchema, projectSchema, sourceSchema } from './schema';
import {
  addBlobRef,
  createNote,
  createProject,
  createSource,
  listNotes,
  listSources,
  mergeCsl,
  readNote,
  readProject,
  readSource,
  setCsl,
  tombstone,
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
