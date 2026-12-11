import * as Y from 'yjs';
import { uuidv7 } from './id';
import {
  type BlobRef,
  type CslItem,
  type ID,
  MAX_QUESTIONS,
  type Note,
  type Origin,
  type Project,
  type Question,
  type Selector,
  type Source,
} from './types';

// Transaction origins. Only USER lands on the undo stack (v1).
export const USER = 'user';
export const IMPORT = 'import';

export const SCHEMA_VERSION = 1;
export const MIN_CLIENT_VERSION = '0.1.0';

const now = () => new Date().toISOString();

// Never replace a key that holds a Y type: a concurrent edit inside the old one would be lost.
function setLeaf(map: Y.Map<unknown>, key: string, value: unknown) {
  if (map.get(key) instanceof Y.AbstractType) throw new Error(`refusing to overwrite Y type at ${key}`);
  if (value === undefined) map.delete(key);
  else map.set(key, value);
}

function setLeaves(map: Y.Map<unknown>, fields: object) {
  for (const [k, v] of Object.entries(fields)) setLeaf(map, k, v);
}

const sources = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('sources');
const notes = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('notes');
export const questions = (doc: Y.Doc) => doc.getMap<Y.Map<unknown>>('questions');

// The id comes first because it names the project's IndexedDB database.
export function createProject(doc: Y.Doc, init: Pick<Project, 'id' | 'title' | 'style'>): Project {
  const project: Project = {
    schemaVersion: SCHEMA_VERSION,
    minClientVersion: MIN_CLIENT_VERSION,
    id: init.id,
    title: init.title,
    style: init.style,
    locale: 'en-US',
    createdAt: now(),
  };
  doc.transact(() => setLeaves(doc.getMap('meta'), project), USER);
  return project;
}

export const readProject = (doc: Y.Doc) => doc.getMap('meta').toJSON() as Project;

export interface NewSource {
  csl: Omit<CslItem, 'id'>;
  provenance?: Record<string, Origin>;
  ids?: Source['ids'];
  lookup?: Source['lookup'];
  id?: ID; // kept when a source moves to another project (D11)
}

export function createSource(doc: Y.Doc, init: NewSource): ID {
  const id = init.id ?? uuidv7();
  const t = now();
  doc.transact(() => {
    const m = new Y.Map<unknown>();
    sources(doc).set(id, m);
    const csl = new Y.Map<unknown>();
    m.set('csl', csl);
    setLeaves(csl, { ...init.csl, id });
    const provenance = new Y.Map<unknown>();
    m.set('provenance', provenance);
    setLeaves(provenance, init.provenance ?? {});
    m.set('blobs', new Y.Map());
    m.set('annotation', new Y.Text());
    setLeaves(m, { id, ids: init.ids ?? {}, lookup: init.lookup, createdAt: t, updatedAt: t });
  }, USER);
  return id;
}

function record(map: Y.Map<Y.Map<unknown>>, id: ID) {
  const m = map.get(id);
  if (!m) throw new Error(`no record ${id}`);
  return m;
}

// One CSL variable per key, so concurrent edits to different variables both survive.
export function setCsl(doc: Y.Doc, sourceId: ID, variable: string, value: unknown, from: Origin) {
  if (variable === 'id') throw new Error('csl.id is the source id');
  doc.transact(() => {
    const m = record(sources(doc), sourceId);
    setLeaf(m.get('csl') as Y.Map<unknown>, variable, value);
    setLeaf(m.get('provenance') as Y.Map<unknown>, variable, value === undefined ? undefined : from);
    setLeaf(m, 'updatedAt', now());
  }, USER);
}

// undefined removes a field (a typed source has no lookup state).
export function setSourceFields(
  doc: Y.Doc,
  sourceId: ID,
  fields: { [K in 'ids' | 'lookup' | 'role' | 'collectionId']?: Source[K] | undefined },
) {
  doc.transact(() => {
    const m = record(sources(doc), sourceId);
    setLeaves(m, { ...fields, updatedAt: now() });
  }, USER);
}

// Write the blob to IndexedDB first, then call this (a reference must never point at a missing blob).
export function addBlobRef(doc: Y.Doc, sourceId: ID, ref: BlobRef) {
  doc.transact(() => {
    const m = record(sources(doc), sourceId);
    // A file attached again gets back the page numbering confirmed before it was removed.
    const kept = (m.get('removedOffsets') as Record<string, number> | undefined)?.[ref.sha256];
    setLeaf(m.get('blobs') as Y.Map<unknown>, ref.sha256, kept === undefined ? ref : { pageOffset: kept, ...ref });
    setLeaf(m, 'updatedAt', now());
  }, USER);
}

// The bytes stay in the browser's store, and the confirmed page numbering on the source, so attaching the
// same file again brings its highlights and pages back.
export function removeBlobRef(doc: Y.Doc, sourceId: ID, sha256: string) {
  doc.transact(() => {
    const m = record(sources(doc), sourceId);
    const blobs = m.get('blobs') as Y.Map<unknown>;
    const offset = (blobs.get(sha256) as BlobRef | undefined)?.pageOffset;
    if (offset !== undefined)
      setLeaf(m, 'removedOffsets', { ...(m.get('removedOffsets') as object | undefined), [sha256]: offset });
    blobs.delete(sha256);
    setLeaf(m, 'updatedAt', now());
  }, USER);
}

// Confirms how a file's printed pages relate to its physical ones. A note whose page came from the old
// numbering follows the new one; a page the student typed differently stays. Before a first confirm, notes
// took the suggested numbering (`suggested`: the PDF's own page labels, or none), which they follow too.
export function confirmPages(doc: Y.Doc, sourceId: ID, sha256: string, offset: number, suggested = 0) {
  doc.transact(() => {
    const m = record(sources(doc), sourceId);
    const blobs = m.get('blobs') as Y.Map<unknown>;
    const ref = blobs.get(sha256) as BlobRef;
    for (const n of notes(doc).values()) {
      const ev = n.get('evidence') as Note['evidence'];
      const page = ev?.selectors.find((x) => x.type === 'PageSelector');
      if (n.get('sourceId') !== sourceId || ev?.blob !== sha256 || page?.type !== 'PageSelector') continue;
      // "012" typed on a confirm followed the numbering as much as "12" did.
      const v = ev.locator?.label === 'page' ? ev.locator.value : '';
      if (!/^-?\d+$/.test(v) || Number(v) !== page.page + (ref.pageOffset ?? suggested)) continue;
      setLeaves(n, {
        evidence: { ...ev, locator: { label: 'page', value: String(page.page + offset) } },
        updatedAt: now(),
      });
    }
    setLeaf(blobs, sha256, { ...ref, pageOffset: offset });
    setLeaf(m, 'updatedAt', now());
  }, USER);
}

export interface NewNote {
  sourceId: ID;
  evidence?: Note['evidence'];
  thinking?: { kind: 'paraphrase' | 'idea'; text: string; blind: boolean };
}

export function createNote(doc: Y.Doc, init: NewNote): ID {
  const id = uuidv7();
  const t = now();
  doc.transact(() => {
    const m = new Y.Map<unknown>();
    notes(doc).set(id, m);
    m.set('questions', new Y.Map());
    m.set('thinkingText', new Y.Text(init.thinking?.text ?? ''));
    const thinking = init.thinking && { kind: init.thinking.kind, blind: init.thinking.blind };
    setLeaves(m, { id, sourceId: init.sourceId, evidence: init.evidence, thinking, createdAt: t, updatedAt: t });
  }, USER);
  return id;
}

export function tombstone(doc: Y.Doc, kind: 'source' | 'note', id: ID) {
  doc.transact(() => {
    const m = record({ source: sources, note: notes }[kind](doc), id);
    const t = now();
    setLeaves(m, { deletedAt: t, updatedAt: t });
  }, USER);
}

// Reads upcast missing fields in the returned object only; they never write defaults back.
export function readSource(doc: Y.Doc, id: ID): Source | undefined {
  const m = sources(doc).get(id);
  if (!m) return undefined;
  const j = m.toJSON();
  return { order: id, provenance: {}, ids: {}, blobs: {}, annotation: '', ...j, csl: { ...j.csl, id } } as Source;
}

export function readNote(doc: Y.Doc, id: ID): Note | undefined {
  const m = notes(doc).get(id);
  if (!m) return undefined;
  const { thinkingText, thinking, ...j } = m.toJSON();
  const note = { order: id, questions: {}, ...j } as Note;
  if (thinking) note.thinking = { ...thinking, text: thinkingText ?? '' };
  return note;
}

export function readQuestion(doc: Y.Doc, id: ID): Question | undefined {
  const m = questions(doc).get(id);
  return m && ({ order: id, ...m.toJSON() } as Question);
}

// D12: `order` is the UUIDv7 id until V5 writes fractional keys; the id breaks ties.
const byOrder = (a: { id: ID; order: string }, b: { id: ID; order: string }) =>
  a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export const listSources = (doc: Y.Doc): Source[] =>
  [...sources(doc).keys()]
    .map((id) => readSource(doc, id) as Source)
    .filter((s) => !s.deletedAt)
    .sort(byOrder);

// Plan V3: an item in a collection is cited with the collection's archive where it names none of its own
// (Chicago: "Benton to Fremont, ..., John Charles Fremont Papers, Southwest Museum Library, Los Angeles").
export function withCollections(list: Source[]): Source[] {
  const byId = new Map(list.map((s) => [s.id, s]));
  return list.map((s) => {
    const parent = s.collectionId ? byId.get(s.collectionId) : undefined;
    if (parent?.csl.type !== 'collection') return s;
    const p = parent.csl;
    const csl = { ...s.csl };
    csl.archive_collection ??= p.title;
    // The collection's city goes with its archive: to an item that names no archive or the same one, and
    // never over a city the item names.
    const same = csl.archive === undefined || csl.archive === p.archive;
    csl.archive ??= p.archive;
    if (same) csl['archive-place'] ??= p['archive-place'];
    return { ...s, csl };
  });
}

// Every live note, or one source's.
export const listNotes = (doc: Y.Doc, sourceId?: ID): Note[] =>
  [...notes(doc).keys()]
    .map((id) => readNote(doc, id) as Note)
    .filter((n) => (sourceId === undefined || n.sourceId === sourceId) && !n.deletedAt)
    .sort(byOrder);

export const listQuestions = (doc: Y.Doc): Question[] =>
  [...questions(doc).keys()]
    .map((id) => readQuestion(doc, id) as Question)
    .filter((q) => !q.deletedAt)
    .sort(byOrder);

// Takes the lowest colour slot no live question holds. Two devices adding a question at once can take the
// same slot; V5 resolves that the same way on every device.
export function createQuestion(doc: Y.Doc, text: string): ID {
  const live = listQuestions(doc);
  if (live.length >= MAX_QUESTIONS) throw new Error(`a project has at most ${MAX_QUESTIONS} questions`);
  const taken = new Set(live.map((q) => q.colour));
  const colour = Array.from({ length: MAX_QUESTIONS }, (_, i) => i + 1).find((c) => !taken.has(c));
  const id = uuidv7();
  const t = now();
  doc.transact(() => {
    const m = new Y.Map<unknown>();
    questions(doc).set(id, m);
    setLeaves(m, { id, text, colour, createdAt: t, updatedAt: t });
  }, USER);
  return id;
}

export function renameQuestion(doc: Y.Doc, id: ID, text: string) {
  doc.transact(() => setLeaves(record(questions(doc), id), { text, updatedAt: now() }), USER);
}

const isLive = (doc: Y.Doc, id: ID) => {
  const q = readQuestion(doc, id);
  return q !== undefined && !q.deletedAt;
};
const mustBeLive = (doc: Y.Doc, id: ID) => {
  if (!isLive(doc, id)) throw new Error('no such question');
};

// The questions a note is filed under, leaving out deleted ones; none means Unsorted.
export const filedUnder = (doc: Y.Doc, note: Note): ID[] => Object.keys(note.questions).filter((id) => isLive(doc, id));

// The earliest-filed live question of a note's, leaving one out; the primary falls back to it.
const earliestFiled = (doc: Y.Doc, note: Y.Map<unknown>, except: ID): ID | undefined =>
  Object.entries((note.get('questions') as Y.Map<unknown>).toJSON() as Note['questions'])
    .filter(([id]) => id !== except && isLive(doc, id))
    .sort(([x, a], [y, b]) => (a.filedAt !== b.filedAt ? (a.filedAt < b.filedAt ? -1 : 1) : x < y ? -1 : 1))[0]?.[0];

// A note re-anchored in the text read now (design, Re-anchor): its selectors move there; its quote, the
// words the student took, stays. A page number that followed the file's confirmed numbering follows the
// note to its new page (as confirmPages matches it); one typed otherwise stays.
export function moveNote(doc: Y.Doc, noteId: ID, selectors: Selector[]) {
  doc.transact(() => {
    const m = record(notes(doc), noteId);
    const ev = m.get('evidence') as Note['evidence'];
    if (!ev) return;
    const from = ev.selectors.find((x) => x.type === 'PageSelector');
    const to = selectors.find((x) => x.type === 'PageSelector');
    const offset = ev.blob ? readSource(doc, m.get('sourceId') as ID)?.blobs[ev.blob]?.pageOffset : undefined;
    const v = ev.locator?.label === 'page' ? ev.locator.value : '';
    const follows =
      from?.type === 'PageSelector' &&
      to?.type === 'PageSelector' &&
      offset !== undefined &&
      /^-?\d+$/.test(v) &&
      Number(v) === from.page + offset;
    const locator = follows ? { label: 'page' as const, value: String(to.page + offset) } : ev.locator;
    setLeaves(m, { evidence: { ...ev, selectors, ...(locator && { locator }) }, updatedAt: now() });
  }, USER);
}

// The first question a note is filed under becomes its primary.
export function fileNote(doc: Y.Doc, noteId: ID, questionId: ID) {
  mustBeLive(doc, questionId);
  doc.transact(() => {
    const m = record(notes(doc), noteId);
    setLeaf(m.get('questions') as Y.Map<unknown>, questionId, { order: noteId, filedAt: now() });
    if (m.get('primaryQuestionId') === undefined) setLeaf(m, 'primaryQuestionId', questionId);
    setLeaf(m, 'updatedAt', now());
  }, USER);
}

// Unfiling the primary question hands primary to the earliest-filed question left, if any.
export function unfileNote(doc: Y.Doc, noteId: ID, questionId: ID) {
  doc.transact(() => {
    const m = record(notes(doc), noteId);
    const filed = m.get('questions') as Y.Map<unknown>;
    setLeaf(filed, questionId, undefined);
    if (m.get('primaryQuestionId') === questionId) setLeaf(m, 'primaryQuestionId', earliestFiled(doc, m, questionId));
    setLeaf(m, 'updatedAt', now());
  }, USER);
}

export function setPrimaryQuestion(doc: Y.Doc, noteId: ID, questionId: ID) {
  mustBeLive(doc, questionId);
  doc.transact(() => {
    const m = record(notes(doc), noteId);
    if (!(m.get('questions') as Y.Map<unknown>).has(questionId)) throw new Error('not filed under that question');
    setLeaves(m, { primaryQuestionId: questionId, updatedAt: now() });
  }, USER);
}

// Notes filed under it stay filed (a deleted question is just left out); the ones it was primary for hand
// primary to their earliest-filed live question.
export function deleteQuestion(doc: Y.Doc, id: ID) {
  doc.transact(() => {
    const t = now();
    setLeaves(record(questions(doc), id), { deletedAt: t, updatedAt: t });
    for (const m of notes(doc).values())
      if (m.get('primaryQuestionId') === id)
        setLeaves(m, { primaryQuestionId: earliestFiled(doc, m, id), updatedAt: t });
  }, USER);
}

// Design merge priority: typed > file imports > Crossref / DataCite > translator > Open Library.
// A field is replaced only by an origin of equal or higher rank, so a `typed` field never changes.
const RANK: Record<Origin, number> = {
  typed: 5,
  ris: 4,
  bibtex: 4,
  csljson: 4,
  crossref: 3,
  datacite: 3,
  translator: 2,
  openlibrary: 1,
};

export function mergeCsl(doc: Y.Doc, sourceId: ID, csl: Omit<CslItem, 'id'>, provenance: Record<string, Origin>) {
  doc.transact(() => {
    const m = record(sources(doc), sourceId);
    const fields = m.get('csl') as Y.Map<unknown>;
    const prov = m.get('provenance') as Y.Map<unknown>;
    for (const [k, v] of Object.entries(csl)) {
      const from = provenance[k];
      if (k === 'id' || v === undefined || !from) continue;
      const old = prov.get(k) as Origin | undefined;
      if (fields.has(k) && old && RANK[old] > RANK[from]) continue;
      setLeaf(fields, k, v);
      setLeaf(prov, k, from);
    }
    setLeaf(m, 'updatedAt', now());
  }, USER);
}

export function setProjectStyle(doc: Y.Doc, style: Project['style']) {
  doc.transact(() => setLeaf(doc.getMap('meta'), 'style', style), USER);
}
