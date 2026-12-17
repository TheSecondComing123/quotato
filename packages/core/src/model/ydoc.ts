import * as Y from 'yjs';
import { uuidv7 } from './id';
import { placeAt } from './order';
import {
  type BlobRef,
  type CslItem,
  type ID,
  type LadderStep,
  MAX_QUESTIONS,
  type Note,
  type Origin,
  type Project,
  type Question,
  type Selector,
  type Source,
  type StyleId,
} from './types';

// Transaction origins. Only USER lands on the undo stack (v1).
export const USER = 'user';
export const IMPORT = 'import';
export const COPY = 'copy';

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

// The printed page a note takes for a physical one until the student types another: the confirmed numbering, else
// the PDF's own label (`labels`, by physical page), else the number.
const printed = (ref: BlobRef | undefined, labels: string[] | null) => (p: number) =>
  ref?.pageOffset !== undefined ? String(p + ref.pageOffset) : labels?.[p - 1]?.trim() || String(p);
// "012" typed on a confirm followed the numbering as much as "12" did.
const sameNumber = (a: string, b: string) =>
  a === b || (/^-?\d+$/.test(a) && /^-?\d+$/.test(b) && Number(a) === Number(b));
const pageOf = (ev: Note['evidence']) => {
  const x = ev?.selectors.find((s) => s.type === 'PageSelector');
  return x?.type === 'PageSelector' ? x.page : undefined;
};
const pageValue = (ev: Note['evidence']) => (ev?.locator?.label === 'page' ? ev.locator.value : '');

// A file put in place of one that won't open takes its notes once it has opened (`labels` are its own), and they're
// found again in its text. A page that followed the old file's numbering (its offset, or the physical number: the
// old labels can't be read) follows the new one's; a page the student typed stays.
export function replaceBlobRef(doc: Y.Doc, sourceId: ID, from: string, to: string, labels: string[] | null = null) {
  doc.transact(() => {
    const blobs = record(sources(doc), sourceId).get('blobs') as Y.Map<unknown>;
    const before = printed(blobs.get(from) as BlobRef | undefined, null);
    const after = printed(blobs.get(to) as BlobRef | undefined, labels);
    for (const n of notes(doc).values()) {
      const ev = n.get('evidence') as Note['evidence'];
      if (n.get('sourceId') !== sourceId || !ev || ev.blob !== from) continue;
      const page = pageOf(ev);
      const follows = page !== undefined && sameNumber(pageValue(ev), before(page));
      const locator = follows ? { label: 'page' as const, value: after(page) } : ev.locator;
      setLeaves(n, { evidence: { ...ev, blob: to, ...(locator && { locator }) }, updatedAt: now() });
    }
    removeBlobRef(doc, sourceId, from);
  }, USER);
}

// Confirms how a file's printed pages relate to its physical ones. A note whose page came from the old
// numbering follows the new one; a page the student typed differently stays. Before a first confirm, notes
// took the PDF's own label for their page (`labels`, by physical page), else the physical number, and follow
// too when that was a number; labels can restart ("47" on one page, "1" on the next).
export function confirmPages(doc: Y.Doc, sourceId: ID, sha256: string, offset: number, labels: string[] | null = null) {
  doc.transact(() => {
    const m = record(sources(doc), sourceId);
    const blobs = m.get('blobs') as Y.Map<unknown>;
    const ref = blobs.get(sha256) as BlobRef;
    const old = printed(ref, labels);
    for (const n of notes(doc).values()) {
      const ev = n.get('evidence') as Note['evidence'];
      const page = pageOf(ev);
      if (n.get('sourceId') !== sourceId || !ev || ev.blob !== sha256 || page === undefined) continue;
      if (!sameNumber(pageValue(ev), old(page))) continue;
      setLeaves(n, {
        evidence: { ...ev, locator: { label: 'page', value: String(page + offset) } },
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
  speaker?: Note['speaker'];
}

// A new note goes to the end of Unsorted, where the student files it from.
export function createNote(doc: Y.Doc, init: NewNote): ID {
  const id = uuidv7();
  const t = now();
  doc.transact(() => {
    const m = new Y.Map<unknown>();
    notes(doc).set(id, m);
    m.set('questions', new Y.Map());
    m.set('thinkingText', new Y.Text(init.thinking?.text ?? ''));
    const thinking = init.thinking && { kind: init.thinking.kind, blind: init.thinking.blind };
    setLeaves(m, {
      id,
      sourceId: init.sourceId,
      evidence: init.evidence,
      thinking,
      speaker: init.speaker,
      createdAt: t,
      updatedAt: t,
    });
    order(doc, id, null);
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

// `primaryQuestionId` reads as the effective primary (design, Invariants): the stored one while the note is filed
// under it and it's live, else the earliest-filed live question, by (filedAt, id).
// `live` is the questions' slots, which a list reads once for all its notes: asking for them per note works out every
// colour again each time.
export function readNote(doc: Y.Doc, id: ID, live: Map<ID, number> = colours(doc)): Note | undefined {
  const m = notes(doc).get(id);
  if (!m) return undefined;
  const { thinkingText, thinking, primaryQuestionId, ...j } = m.toJSON();
  const note = { order: id, questions: {}, ...j } as Note;
  if (thinking) note.thinking = { ...thinking, text: thinkingText ?? '' };
  const filed = Object.entries(note.questions).filter(([q]) => live.has(q));
  const primary = filed.some(([q]) => q === primaryQuestionId)
    ? primaryQuestionId
    : filed.sort(([x, a], [y, b]) =>
        a.filedAt !== b.filedAt ? (a.filedAt < b.filedAt ? -1 : 1) : x < y ? -1 : 1,
      )[0]?.[0];
  if (primary) note.primaryQuestionId = primary;
  return note;
}

export function readQuestion(doc: Y.Doc, id: ID): Question | undefined {
  const m = questions(doc).get(id);
  if (!m) return undefined;
  const q = { order: id, ...m.toJSON() } as Question;
  if (!q.deletedAt) q.colour = colours(doc).get(id) ?? 0;
  return q;
}

// Design, Invariants: live questions by (createdAt, id) each keep their stored slot unless an earlier one holds it;
// those that lost one then take the lowest free slots, in the same order. Past the eighth, none: two devices can each
// add an eighth question at once.
function colours(doc: Y.Doc): Map<ID, number> {
  const live = [...questions(doc).values()]
    .filter((m) => m.get('deletedAt') === undefined)
    .map((m) => ({ id: m.get('id') as ID, at: m.get('createdAt') as string, colour: m.get('colour') as number }))
    .sort((a, b) => (a.at !== b.at ? (a.at < b.at ? -1 : 1) : a.id < b.id ? -1 : 1))
    .slice(0, MAX_QUESTIONS);
  const out = new Map<ID, number>();
  const lost = live.filter((q) => {
    if ([...out.values()].includes(q.colour)) return true;
    out.set(q.id, q.colour);
    return false;
  });
  const taken = new Set(out.values());
  const free = Array.from({ length: MAX_QUESTIONS }, (_, i) => i + 1).filter((c) => !taken.has(c));
  lost.forEach((q, i) => {
    out.set(q.id, free[i] as number);
  });
  return out;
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

// Every live note, or one source's. The question slots are worked out once, and a source's notes are the only ones read:
// a screen asks for each source's notes in turn.
export function listNotes(doc: Y.Doc, sourceId?: ID): Note[] {
  const live = colours(doc);
  return [...notes(doc)]
    .filter(([, m]) => (sourceId === undefined || m.get('sourceId') === sourceId) && !m.get('deletedAt'))
    .map(([id]) => readNote(doc, id, live) as Note)
    .sort(byOrder);
}

// Live questions with a colour. One past the eighth, which only two devices adding at once can make, shows once a
// slot frees.
export const listQuestions = (doc: Y.Doc): Question[] =>
  [...questions(doc).keys()]
    .map((id) => readQuestion(doc, id) as Question)
    .filter((q) => !q.deletedAt && q.colour)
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
    climb(doc, { kind: 'question', questionId: id, text });
  }, USER);
  return id;
}

export function renameQuestion(doc: Y.Doc, id: ID, text: string) {
  doc.transact(() => {
    setLeaves(record(questions(doc), id), { text, updatedAt: now() });
    climb(doc, { kind: 'question', questionId: id, text });
  }, USER);
}

type Rung = LadderStep extends infer S ? (S extends LadderStep ? Omit<S, 'id' | 'createdAt'> : never) : never;
const ladderOf = (doc: Y.Doc) => doc.getArray<LadderStep>('ladder');

// Appends a version of the topic, a question's wording or the thesis.
export function climb(doc: Y.Doc, step: Rung) {
  // Copied in and out: a stored step is the replica's own object, and changing it would change history unsynced.
  const copy = structuredClone({ id: uuidv7(), createdAt: now(), ...step }) as LadderStep;
  doc.transact(() => ladderOf(doc).push([copy]), USER);
}

// Every version, oldest first; two devices' versions interleave by time.
export const ladder = (doc: Y.Doc): LadderStep[] =>
  ladderOf(doc)
    .toArray()
    .map((x) => structuredClone(x))
    .sort((a, b) => (a.createdAt !== b.createdAt ? (a.createdAt < b.createdAt ? -1 : 1) : a.id < b.id ? -1 : 1));

export function setSpeaker(doc: Y.Doc, noteId: ID, speaker: Note['speaker']) {
  doc.transact(() => setLeaves(record(notes(doc), noteId), { speaker, updatedAt: now() }), USER);
}

// A note shows under, and can be filed under, a live question with a colour: never one past the eighth. A filing
// under a deleted or overflow question stays stored, and shows again when the question comes back or a slot opens.
const isLive = (doc: Y.Doc, id: ID, live = colours(doc)) => live.has(id);
const mustBeLive = (doc: Y.Doc, id: ID) => {
  if (!isLive(doc, id)) throw new Error('no such question');
};

// The questions a note is filed under, leaving out deleted ones; none means Unsorted.
// A loop over many notes passes `live` (colours of the questions) so it is worked out once.
export const filedUnder = (doc: Y.Doc, note: Note, live = colours(doc)): ID[] =>
  Object.keys(note.questions).filter((id) => live.has(id));

// A column of the board: the notes filed under a question in its order, or Unsorted's (no live question) in theirs.
// Both sort by (key, id) (VD6).
// A note's place in a question's column, apart from its filing: a key written into the filing would rewrite it,
// and undo another device's unfile of it. A filing from before keeps its key there until the note is next placed.
// Unsorted keeps its key on the note.
const orders = (doc: Y.Doc) => doc.getMap<string>('orders');
const keyIn = (doc: Y.Doc, questionId: ID | null) => (n: Note) =>
  questionId ? (orders(doc).get(`${n.id} ${questionId}`) ?? (n.questions[questionId]?.order || n.id)) : n.order;

const inOrder = (doc: Y.Doc, questionId: ID | null, notes: Note[]): Note[] => {
  const keyOf = keyIn(doc, questionId);
  return notes
    .map((n) => ({ n, key: keyOf(n) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.n.id < b.n.id ? -1 : a.n.id > b.n.id ? 1 : 0))
    .map((x) => x.n);
};

export function column(doc: Y.Doc, questionId: ID | null): Note[] {
  const live = colours(doc);
  return inOrder(
    doc,
    questionId,
    listNotes(doc).filter((n) =>
      questionId ? live.has(questionId) && questionId in n.questions : !filedUnder(doc, n, live).length,
    ),
  );
}

// Every column at once, each as `column` would give it, from one read of the notes (calling `column` for each question
// reads every note again each time).
export function columns(doc: Y.Doc): { unsorted: Note[]; byQuestion: Map<ID, Note[]> } {
  const live = colours(doc);
  const byQuestion = new Map<ID, Note[]>([...live.keys()].map((q) => [q, []]));
  const unsorted: Note[] = [];
  for (const n of listNotes(doc)) {
    const filed = Object.keys(n.questions).filter((q) => live.has(q));
    if (!filed.length) unsorted.push(n);
    for (const q of filed) byQuestion.get(q)?.push(n);
  }
  for (const [q, notes] of byQuestion) byQuestion.set(q, inOrder(doc, q, notes));
  return { unsorted: inOrder(doc, null, unsorted), byQuestion };
}

// Gives a note the key for `index` of a column (by default its end), the note itself left out; keyless notes before
// `index` get keys first.
function order(doc: Y.Doc, noteId: ID, questionId: ID | null, index?: number) {
  const rest = column(doc, questionId).filter((n) => n.id !== noteId);
  const { key, rekeyed } = placeAt(rest.map(keyIn(doc, questionId)), index ?? rest.length);
  const write = (id: ID, k: string) => {
    if (questionId) orders(doc).set(`${id} ${questionId}`, k);
    else setLeaf(record(notes(doc), id), 'order', k);
  };
  rekeyed.forEach((k, i) => {
    write((rest[i] as Note).id, k);
  });
  write(noteId, key);
}

// The board's move: a note dragged from one column to another, or picked with Move to. Into a question it's filed
// there at `index` and taken out of the column it came from; into Unsorted it leaves every question.
export function placeNote(doc: Y.Doc, noteId: ID, from: ID | null, to: ID | null, index: number) {
  if (to) mustBeLive(doc, to);
  doc.transact(() => {
    const m = record(notes(doc), noteId);
    const filed = m.get('questions') as Y.Map<unknown>;
    if (to === null) for (const q of [...filed.keys()]) if (isLive(doc, q)) setLeaf(filed, q, undefined);
    if (from && from !== to) setLeaf(filed, from, undefined);
    if (to && !filed.has(to)) setLeaf(filed, to, { filedAt: now() });
    order(doc, noteId, to, index);
    setLeaf(m, 'updatedAt', now());
  }, USER);
}

// A note re-anchored in the text read now (design, Re-anchor): its selectors move there; its quote, the
// words the student took, stays. A page that followed the file's numbering (`labels` as in confirmPages) follows
// the note to its new page; one typed otherwise stays.
export function moveNote(doc: Y.Doc, noteId: ID, selectors: Selector[], labels: string[] | null = null) {
  doc.transact(() => {
    const m = record(notes(doc), noteId);
    const ev = m.get('evidence') as Note['evidence'];
    if (!ev) return;
    const from = pageOf(ev);
    const to = selectors.find((x) => x.type === 'PageSelector');
    const at = printed(ev.blob ? readSource(doc, m.get('sourceId') as ID)?.blobs[ev.blob] : undefined, labels);
    const follows = from !== undefined && to?.type === 'PageSelector' && sameNumber(pageValue(ev), at(from));
    const locator = follows ? { label: 'page' as const, value: at(to.page) } : ev.locator;
    setLeaves(m, { evidence: { ...ev, selectors, ...(locator && { locator }) }, updatedAt: now() });
  }, USER);
}

// Filed at the end of the question's column. Its primary is read as the earliest filed until the student picks one.
export function fileNote(doc: Y.Doc, noteId: ID, questionId: ID) {
  mustBeLive(doc, questionId);
  doc.transact(() => {
    const m = record(notes(doc), noteId);
    setLeaf(m.get('questions') as Y.Map<unknown>, questionId, { filedAt: now() });
    order(doc, noteId, questionId);
    setLeaf(m, 'updatedAt', now());
  }, USER);
}

// Primary then falls back to the earliest-filed question left, as reads compute it.
export function unfileNote(doc: Y.Doc, noteId: ID, questionId: ID) {
  doc.transact(() => {
    const m = record(notes(doc), noteId);
    setLeaf(m.get('questions') as Y.Map<unknown>, questionId, undefined);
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

// Notes filed under it stay filed, a deleted question just left out, so restoring it brings their filings and
// primary back; until then reads hand primary to the earliest-filed live question.
export function deleteQuestion(doc: Y.Doc, id: ID) {
  doc.transact(() => {
    const t = now();
    setLeaves(record(questions(doc), id), { deletedAt: t, updatedAt: t });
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

export function setNhd(doc: Y.Doc, nhd: Project['nhd']) {
  doc.transact(() => setLeaf(doc.getMap('meta'), 'nhd', nhd), USER);
}

// The changed runs of words from `base` to `text`, as base character ranges and what replaces them (an LCS over
// words and the spaces between them; an annotation is a few sentences).
function changes(base: string, text: string) {
  const a = base.match(/\s+|\S+/g) ?? [];
  const b = text.match(/\s+|\S+/g) ?? [];
  const lcs = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      (lcs[i] as Uint16Array)[j] =
        a[i] === b[j]
          ? ((lcs[i + 1] as Uint16Array)[j + 1] as number) + 1
          : Math.max((lcs[i + 1] as Uint16Array)[j] as number, (lcs[i] as Uint16Array)[j + 1] as number);
  const out: { from: number; to: number; insert: string }[] = [];
  let at = 0;
  let open: { from: number; to: number; insert: string } | undefined;
  for (let i = 0, j = 0; i < a.length || j < b.length; ) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      open = undefined;
      at += (a[i++] as string).length;
      j++;
      continue;
    }
    if (!open) {
      open = { from: at, to: at, insert: '' };
      out.push(open);
    }
    const del =
      j >= b.length ||
      (i < a.length && ((lcs[i + 1] as Uint16Array)[j] as number) >= ((lcs[i] as Uint16Array)[j + 1] as number));
    if (del) {
      at += (a[i++] as string).length;
      open.to = at;
    } else open.insert += b[j++];
  }
  return out;
}

// A text as an editor opened it. Saving applies only the runs the editor changed, at positions tied to the
// characters it opened with, so an edit another device made meanwhile anywhere outside those runs stays. The
// positions name characters, not offsets, so they hold in a session's document reopened after a takeover.
function editText(doc: Y.Doc, text: (d: Y.Doc) => Y.Text) {
  const t = text(doc);
  const base = t.toString();
  // before[i] sits just before base character i; after[i] just after character i - 1.
  const before = Array.from({ length: base.length + 1 }, (_, i) => Y.createRelativePositionFromTypeIndex(t, i));
  const after = Array.from({ length: base.length + 1 }, (_, i) => Y.createRelativePositionFromTypeIndex(t, i, -1));
  return {
    base,
    // Call inside a transaction.
    save(d: Y.Doc, next: string) {
      const t2 = text(d);
      const at = (p: Y.RelativePosition | undefined) =>
        (p && Y.createAbsolutePositionFromRelativePosition(p, d)?.index) ?? t2.length;
      for (const c of changes(base, next).reverse()) {
        // a replacement takes the place of what it deletes; an insertion sits after the character before it
        const from = c.to > c.from || !c.from ? at(before[c.from]) : at(after[c.from]);
        if (c.to > c.from) t2.delete(from, Math.max(0, at(after[c.to]) - from));
        if (c.insert) t2.insert(from, c.insert);
      }
    },
  };
}

export function editAnnotation(doc: Y.Doc, sourceId: ID) {
  const e = editText(doc, (d) => record(sources(d), sourceId).get('annotation') as Y.Text);
  return {
    base: e.base,
    save(d: Y.Doc, next: string) {
      d.transact(() => {
        e.save(d, next);
        setLeaf(record(sources(d), sourceId), 'updatedAt', now());
      }, USER);
    },
  };
}

// A note's thinking, edited as an annotation is; its kind and blind flag are set with it.
export function editThinking(doc: Y.Doc, noteId: ID) {
  const e = editText(doc, (d) => record(notes(d), noteId).get('thinkingText') as Y.Text);
  return {
    base: e.base,
    save(d: Y.Doc, next: string, kind: 'paraphrase' | 'idea', blind: boolean) {
      d.transact(() => {
        e.save(d, next);
        setLeaves(record(notes(d), noteId), { thinking: { kind, blind }, updatedAt: now() });
      }, USER);
    },
  };
}

export const setAnnotation = (doc: Y.Doc, sourceId: ID, text: string) => editAnnotation(doc, sourceId).save(doc, text);

// NHD asks for an annotated bibliography split into primary and secondary sources, so an NHD project starts with both.
export function bibliographyOptions(project: Project): NonNullable<Project['bibliography']> {
  return project.bibliography ?? { annotated: !!project.nhd, split: !!project.nhd };
}

export function setBibliographyOptions(doc: Y.Doc, options: NonNullable<Project['bibliography']>) {
  doc.transact(() => setLeaf(doc.getMap('meta'), 'bibliography', options), USER);
}

// V6 Stale copies: what each copy gave, by source, style, mode and locator, so a later render that differs can
// say so. Chicago's note is Full until one of the source's notes has been copied.
export type Copy = {
  sourceId: ID;
  style: StyleId;
  mode: string;
  locator?: { label: string; value: string };
  via?: ID; // a note copied with its quote: its page and speaker are read from the note, so a fix to either shows
  text: string;
  at: string;
};
const copies = (doc: Y.Doc) => doc.getMap<{ text: string; at: string }>('copies');

export function rememberCopy(doc: Y.Doc, c: Omit<Copy, 'at'>) {
  const mode = c.via ? `${c.mode}@${c.via}` : c.mode;
  const where = c.locator && !c.via ? ` ${c.locator.label} ${c.locator.value}` : '';
  doc.transact(() => copies(doc).set(`${c.sourceId} ${c.style} ${mode}${where}`, { text: c.text, at: now() }), COPY);
}

// A note's copies are one per note and mode, the latest; a key written with its page before V6's review is read
// the same way.
export function listCopies(doc: Y.Doc, style: StyleId): Copy[] {
  const out = new Map<string, Copy>();
  for (const [k, v] of copies(doc).entries()) {
    const [sourceId, st, modeVia, label, ...value] = k.split(' ');
    const [mode, via] = (modeVia ?? '').split('@');
    if (st !== style || !sourceId || !mode) continue;
    const c: Copy = {
      sourceId,
      style,
      mode,
      ...(label && !via && { locator: { label, value: value.join(' ') } }),
      ...(via && { via }),
      ...v,
    };
    const key = via ? `${sourceId} ${mode}@${via}` : k;
    const seen = out.get(key);
    if (!seen || seen.at < c.at) out.set(key, c);
  }
  return [...out.values()];
}

// What the bibliography lists: an item in a collection is cited on its own in notes, and the collection stands for it.
export const inBibliography = (sources: Source[]) => {
  const collections = new Set(sources.filter((s) => s.csl.type === 'collection').map((s) => s.id));
  return sources.filter((s) => !(s.collectionId && collections.has(s.collectionId)));
};
