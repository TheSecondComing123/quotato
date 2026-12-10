import * as Y from 'yjs';
import { uuidv7 } from './id';
import type { BlobRef, CslItem, ID, Note, Origin, Project, Source } from './types';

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
// Part of the file format; the PoC has no logic for questions (PRD non-goals).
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
  fields: { [K in 'ids' | 'lookup' | 'role']?: Source[K] | undefined },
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
    setLeaf(m.get('blobs') as Y.Map<unknown>, ref.sha256, ref);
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
    const m = record(kind === 'source' ? sources(doc) : notes(doc), id);
    const t = now();
    setLeaves(m, { deletedAt: t, updatedAt: t });
  }, USER);
}

// Reads upcast missing fields in the returned object only; they never write defaults back.
export function readSource(doc: Y.Doc, id: ID): Source | undefined {
  const m = sources(doc).get(id);
  if (!m) return undefined;
  const j = m.toJSON();
  return { provenance: {}, ids: {}, blobs: {}, annotation: '', ...j, csl: { ...j.csl, id } } as Source;
}

export function readNote(doc: Y.Doc, id: ID): Note | undefined {
  const m = notes(doc).get(id);
  if (!m) return undefined;
  const { thinkingText, thinking, ...j } = m.toJSON();
  const note = { questions: {}, ...j } as Note;
  if (thinking) note.thinking = { ...thinking, text: thinkingText ?? '' };
  return note;
}

// D12: lists sort by UUIDv7 id (creation order); no fractional indexing in the PoC.
const byId = (a: { id: ID }, b: { id: ID }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export const listSources = (doc: Y.Doc): Source[] =>
  [...sources(doc).keys()]
    .map((id) => readSource(doc, id) as Source)
    .filter((s) => !s.deletedAt)
    .sort(byId);

export const listNotes = (doc: Y.Doc, sourceId: ID): Note[] =>
  [...notes(doc).keys()]
    .map((id) => readNote(doc, id) as Note)
    .filter((n) => n.sourceId === sourceId && !n.deletedAt)
    .sort(byId);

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
