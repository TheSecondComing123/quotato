import { strToU8, type Zippable, zipSync } from 'fflate';
import * as Y from 'yjs';
import { err, ok, type Result } from '../errors';
import { validateNote, validateProject, validateQuestion, validateSource } from '../model/gen/validate.js';
import { validKey } from '../model/order';
import type { BlobRef, Source } from '../model/types';
import { listNotes, listSources, readNote, readProject, readSource } from '../model/ydoc';
import { MAX_CLIP_BYTES, pngSize } from '../reader/clip';
import { sanitize } from '../sources/sanitize';
import { readZip } from './zip';

// The `.quotato` file (design doc, "Yjs schema and .quotato file"). Every entry is stored, not deflated: the
// big ones (PDFs) don't shrink, and a stored file can never trip the importer's ratio cap.
export const FORMAT_VERSION = 1;
export const APP_VERSION = '0.1.0';
const MB = 1024 * 1024;
export const LIMITS = { total: 300 * MB, doc: 50 * MB, entries: 5000, ratio: 20 };

const BLOB = /^blobs\/([0-9a-f]{64})$/;
const PAGETEXT = /^pagetext\/([0-9a-f]{64})\.e([1-9][0-9]{0,5})\.json$/;
const SKIPPED = new Set(['export.csl.json', 'notes.json', 'README.txt']); // for people and other tools
const allowed = (n: string) =>
  n === 'manifest.json' || n === 'doc.yjs' || SKIPPED.has(n) || BLOB.test(n) || PAGETEXT.test(n);

export interface Manifest {
  format: 'quotato';
  formatVersion: number;
  schemaVersion: number;
  minClientVersion: string;
  appVersion: string;
  projectId: string;
  title: string;
  exportedAt: string;
  storage?: 'folder'; // one browser's file in a project folder (decision 0018): no blobs/ or pagetext/
}

export interface PageText {
  sha: string;
  extractor: number;
  pages: string[];
}

export interface Files {
  blobs: Map<string, Uint8Array>; // sha256 -> bytes
  pagetext: PageText[];
}

export interface Imported extends Files {
  manifest: Manifest;
  update: Uint8Array; // doc.yjs as stored, Yjs update v2
  doc: Y.Doc;
  missing: string[]; // files the project refers to that the backup doesn't hold
}

const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
export const sha256 = async (data: Uint8Array) =>
  hex(await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>));
const utf8 = (data: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(data);
const json = (v: unknown) => strToU8(JSON.stringify(v, null, 2));

const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;
// undefined when the version is malformed.
function newerThanApp(v: unknown): boolean | undefined {
  const m = typeof v === 'string' ? VERSION.exec(v) : null;
  if (!m) return undefined;
  const ours = APP_VERSION.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = Number(m[i + 1]) - (ours[i] as number);
    if (d) return d > 0;
  }
  return false;
}

const UUID7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function checkManifest(m: unknown): Result<Manifest> {
  if (typeof m !== 'object' || m === null) return err('F001', 'manifest is not an object');
  const r = m as Record<string, unknown>;
  if (r.format !== 'quotato') return err('F001', 'not a Quotato backup');
  if (!Number.isInteger(r.formatVersion) || (r.formatVersion as number) < 1) return err('F001', 'formatVersion');
  if (!Number.isInteger(r.schemaVersion) || (r.schemaVersion as number) < 1) return err('F001', 'schemaVersion');
  if (typeof r.projectId !== 'string' || !UUID7.test(r.projectId)) return err('F001', 'projectId');
  const newer = newerThanApp(r.minClientVersion);
  if (newer === undefined) return err('F001', 'minClientVersion');
  // The design opens these read-only; the PoC has no read-only import, so it refuses them (decision 0010).
  if (newer || (r.formatVersion as number) > FORMAT_VERSION) return err('F009', 'made by a newer Quotato');
  return ok(m as Manifest);
}

// A record as the app writes it: these keys hold these Y types, every other key holds plain JSON.
type YType = typeof Y.Map | typeof Y.Text;
function shaped(m: unknown, ytypes: Record<string, YType>, required: string[]): m is Y.Map<unknown> {
  if (!(m instanceof Y.Map)) return false;
  for (const [k, v] of m.entries()) {
    const want = ytypes[k];
    if (want ? !(v instanceof want) : v instanceof Y.AbstractType) return false;
  }
  return required.every((k) => m.get(k) instanceof (ytypes[k] as YType));
}

const why = (v: { errors?: { instancePath: string; message?: string }[] | null }) =>
  `${v.errors?.[0]?.instancePath} ${v.errors?.[0]?.message}`;

// R4: every CSL string is already what sanitize() makes of it, as every ingest path stores it.
function unsafeString(v: unknown): string | undefined {
  if (typeof v === 'string') return sanitize(v) === v ? undefined : v;
  if (Array.isArray(v)) {
    for (const x of v) {
      const u = unsafeString(x);
      if (u !== undefined) return u;
    }
    return undefined;
  }
  return v && typeof v === 'object' ? unsafeString(Object.values(v)) : undefined;
}

// Every file the doc refers to: each source's, and the picture of each clipped note. Tombstoned records count (a
// backup is the exact snapshot).
export function refsOf(doc: Y.Doc): BlobRef[] {
  const out = new Map<string, BlobRef>();
  const add = (ref: BlobRef) => out.set(`${ref.sha256}:${ref.pageText?.extractor}`, ref);
  for (const id of doc.getMap('sources').keys())
    for (const ref of Object.values(readSource(doc, id)?.blobs ?? {})) add(ref);
  for (const id of doc.getMap('notes').keys()) {
    const image = readNote(doc, id)?.evidence?.clip?.image;
    if (image) add(image);
  }
  return [...out.values()];
}

// The structural walk, then the JSON Schemas on each record as the app reads it, then the markup rule.
// Returns every blob reference, by hash.
export function checkDoc(doc: Y.Doc, manifest: Manifest): Result<Map<string, BlobRef[]>> {
  const bad = (detail: string) => err<Map<string, BlobRef[]>>('F012', detail);
  if (!shaped(doc.getMap('meta'), {}, [])) return bad('meta');
  const sources = doc.getMap<unknown>('sources');
  const notes = doc.getMap<unknown>('notes');
  for (const [id, m] of sources.entries()) {
    const ytypes = { csl: Y.Map, provenance: Y.Map, blobs: Y.Map, annotation: Y.Text };
    if (!shaped(m, ytypes, ['csl', 'provenance', 'blobs'])) return bad(`source ${id}`);
    if (!['csl', 'provenance', 'blobs'].every((k) => shaped(m.get(k), {}, []))) return bad(`source ${id}`);
    if (m.get('id') !== id || (m.get('csl') as Y.Map<unknown>).get('id') !== id) return bad(`source ${id}: id`);
  }
  const questions = doc.getMap<unknown>('questions');
  for (const [id, m] of questions.entries()) {
    if (!shaped(m, {}, []) || m.get('id') !== id) return bad(`question ${id}`);
  }
  for (const [id, m] of notes.entries()) {
    if (!shaped(m, { questions: Y.Map, thinkingText: Y.Text }, ['questions'])) return bad(`note ${id}`);
    const filed = m.get('questions') as Y.Map<unknown>;
    if (!shaped(filed, {}, [])) return bad(`note ${id}`);
    if (m.get('id') !== id || !sources.has(m.get('sourceId') as string)) return bad(`note ${id}: ids`);
    if (![...filed.keys()].every((q) => questions.has(q))) return bad(`note ${id}: questions`);
    const keys = [m.get('order'), ...[...filed.values()].map((f) => (f as { order?: unknown } | null)?.order)];
    if (!keys.every((k) => typeof k !== 'string' || validKey(k))) return bad(`note ${id}: order`);
  }
  // Order keys placeAt will read: one it can't makes every later move in that column throw.
  for (const [k, v] of doc.getMap<unknown>('orders').entries()) {
    if (typeof v !== 'string' || !validKey(v)) return bad(`order ${k}`);
  }
  for (const [k, v] of doc.getMap<unknown>('copies').entries()) {
    const c = v as { text?: unknown; at?: unknown } | null;
    if (typeof c?.text !== 'string' || typeof c.at !== 'string') return bad(`copy ${k}`);
  }
  for (const [k, v] of doc.getMap<unknown>('dismissed').entries()) {
    if (typeof (v as { fingerprint?: unknown } | null)?.fingerprint !== 'string') return bad(`dismissed ${k}`);
  }

  const project = readProject(doc);
  if (!validateProject(project)) return bad(`project${why(validateProject)}`);
  if (project.id !== manifest.projectId) return bad('project id differs from the manifest');
  const newer = newerThanApp(project.minClientVersion);
  if (newer === undefined) return bad('minClientVersion');
  if (newer) return err('F009', 'made by a newer Quotato');

  const refs = new Map<string, BlobRef[]>();
  for (const id of sources.keys()) {
    const s = readSource(doc, id) as Source; // the key exists
    if (!validateSource(s)) return bad(`source ${id}${why(validateSource)}`);
    for (const [k, ref] of Object.entries(s.blobs)) {
      if (ref.sha256 !== k) return bad(`source ${id}: blob ${k}`);
      refs.set(k, [...(refs.get(k) ?? []), ref]);
    }
    const markup = unsafeString(s.csl);
    if (markup !== undefined) return err('F013', `source ${id}: ${JSON.stringify(markup.slice(0, 80))}`);
  }
  for (const id of notes.keys()) {
    const n = readNote(doc, id);
    if (!validateNote(n)) return bad(`note ${id}${why(validateNote)}`);
    const markup = unsafeString(n?.speaker);
    if (markup !== undefined) return err('F013', `note ${id}: ${JSON.stringify(markup.slice(0, 80))}`);
    const image = n?.evidence?.clip?.image;
    if (image) {
      if (image.bytes > MAX_CLIP_BYTES) return bad(`note ${id}: clip`);
      refs.set(image.sha256, [...(refs.get(image.sha256) ?? []), image]);
    }
  }
  for (const id of questions.keys()) {
    // The stored record: a read gives the effective colour, 0 for a question past the eighth.
    const q = { order: id, ...(questions.get(id) as Y.Map<unknown>).toJSON() };
    if (!validateQuestion(q)) return bad(`question ${id}${why(validateQuestion)}`);
  }
  return ok(refs);
}

// A `blobs/` or `pagetext/` entry checked against the project's references to it: it must match its hash and stated
// size. Undefined for an entry no reference points at, which is dropped.
export async function checkFile(
  name: string,
  data: Uint8Array,
  refs: Map<string, BlobRef[]>,
): Promise<Result<{ sha: string; data: Uint8Array } | PageText | undefined>> {
  const b = BLOB.exec(name);
  if (b) {
    const rs = refs.get(b[1] as string);
    if (!rs) return ok(undefined);
    if ((await sha256(data)) !== b[1] || rs.some((r) => r.bytes !== data.length)) return err('F010', name);
    // A clip's picture must be a PNG within the caps the reader's clips keep to.
    if (rs.some((r) => r.mime === 'image/png') && !pngSize(data)) return err('F010', name);
    return ok({ sha: b[1] as string, data });
  }
  const t = PAGETEXT.exec(name);
  if (!t) return ok(undefined);
  const extractor = Number(t[2]);
  const rs = (refs.get(t[1] as string) ?? []).filter((r) => r.pageText?.extractor === extractor);
  if (!rs.length) return ok(undefined);
  const hash = await sha256(data);
  let pages: unknown;
  try {
    pages = JSON.parse(utf8(data));
  } catch {
    return err('F010', name);
  }
  if (rs.some((r) => r.pageText?.sha256 !== hash) || !Array.isArray(pages) || pages.some((p) => typeof p !== 'string'))
    return err('F010', name);
  return ok({ sha: t[1] as string, extractor, pages });
}

// R13. `applying` runs just before the update is applied, so the caller can start its watchdog.
export async function importBackup(file: Blob, applying?: () => void, limits = LIMITS): Promise<Result<Imported>> {
  const zip = await readZip(
    file,
    { ...limits, entry: (n) => (n === 'doc.yjs' ? limits.doc : limits.total) },
    allowed,
    (n) => !SKIPPED.has(n),
  );
  if (!zip.ok) return zip;
  const files = zip.value;
  const manifestBytes = files.get('manifest.json');
  const update = files.get('doc.yjs');
  if (!manifestBytes || !update) return err('F001', 'no manifest.json or doc.yjs');
  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8(manifestBytes));
  } catch {
    return err('F002', 'manifest.json');
  }
  const manifest = checkManifest(parsed);
  if (!manifest.ok) return manifest;

  applying?.();
  const doc = new Y.Doc();
  try {
    Y.applyUpdateV2(doc, update);
  } catch (e) {
    return err('F011', String(e));
  }
  // Updates whose dependencies are missing are held back silently, not rejected.
  if (doc.store.pendingStructs || doc.store.pendingDs) return err('F011', 'missing dependencies');
  const refs = checkDoc(doc, manifest.value);
  if (!refs.ok) return refs;

  const blobs = new Map<string, Uint8Array>();
  const pagetext: PageText[] = [];
  for (const [name, data] of files) {
    const f = await checkFile(name, data, refs.value);
    if (!f.ok) return f;
    if (f.value && 'pages' in f.value) pagetext.push(f.value);
    else if (f.value) blobs.set(f.value.sha, f.value.data);
  }
  const missing = [...refs.value.keys()].filter((s) => !blobs.has(s));
  return ok({ manifest: manifest.value, update, doc, blobs, pagetext, missing });
}

const README = `This is a Quotato backup. Open it with "Open a backup" on Quotato's home screen.

export.csl.json lists the sources as CSL-JSON and notes.json lists the notes, for reading or for other tools.
Quotato restores from doc.yjs, blobs/ and pagetext/ and ignores those two files.
`;

const FOLDER_README = `This is one browser's copy of a Quotato project, in a folder Quotato keeps its projects in. The PDFs are
in the folder's attachments/. To open it, connect this folder from Quotato's home screen in Chrome or Edge.
`;

// Decision 0018: one browser's file in a project folder, the doc without its files.
export function buildFolderFile(update: Uint8Array, exportedAt: string): Uint8Array {
  return zipSync(parts(update, [], exportedAt, 'folder'), { level: 0 });
}

export function buildBackup(update: Uint8Array, files: Files, exportedAt: string): Uint8Array {
  const entries = parts(update, files.pagetext, exportedAt);
  for (const [sha, data] of files.blobs) entries[`blobs/${sha}`] = data;
  return zipSync(entries, { level: 0 });
}

// What importBackup will count as the backup's unpacked size (LIMITS.total), with the files given as sizes.
export function backupSize(update: Uint8Array, blobBytes: number[], pagetext: PageText[], exportedAt: string) {
  const entries = parts(update, pagetext, exportedAt);
  return (
    Object.values(entries).reduce((n, e) => n + (e as Uint8Array).length, 0) + blobBytes.reduce((a, b) => a + b, 0)
  );
}

// Every entry but the files' bytes.
function parts(update: Uint8Array, pagetext: PageText[], exportedAt: string, storage?: 'folder'): Zippable {
  const doc = new Y.Doc();
  Y.applyUpdateV2(doc, update);
  const project = readProject(doc);
  const manifest: Manifest = {
    format: 'quotato',
    formatVersion: FORMAT_VERSION,
    schemaVersion: project.schemaVersion,
    minClientVersion: project.minClientVersion,
    appVersion: APP_VERSION,
    projectId: project.id,
    title: project.title,
    exportedAt,
    ...(storage && { storage }),
  };
  const sources = listSources(doc);
  const entries: Zippable = { 'manifest.json': json(manifest), 'doc.yjs': update };
  for (const t of pagetext) entries[`pagetext/${t.sha}.e${t.extractor}.json`] = strToU8(JSON.stringify(t.pages));
  entries['export.csl.json'] = json(sources.map((s) => s.csl));
  entries['notes.json'] = json(sources.flatMap((s) => listNotes(doc, s.id)));
  entries['README.txt'] = strToU8(storage ? FOLDER_README : README);
  return entries;
}

// R12: the backup is read back by the real importer and must equal what went in before anyone downloads it.
export async function exportBackup(
  update: Uint8Array,
  files: Files,
  exportedAt: string,
): Promise<Result<{ zip: Uint8Array; missing: string[] }>> {
  const zip = buildBackup(update, files, exportedAt);
  const back = await importBackup(new Blob([zip as Uint8Array<ArrayBuffer>]));
  if (!back.ok) return back;
  const doc = new Y.Doc();
  Y.applyUpdateV2(doc, update);
  if (canonical(await summarize(doc, files)) !== canonical(await summarize(back.value.doc, back.value))) {
    return err('F002', 'the backup reads back differently');
  }
  return ok({ zip, missing: back.value.missing });
}

// Plan M5 step 5: what must survive a backup. State vector and delete set, every record as stored
// (tombstones included), and the hash of every file and page text.
export async function summarize(doc: Y.Doc, files: Files) {
  const snap = Y.snapshot(doc);
  const byClient = (a: [number, unknown], b: [number, unknown]) => a[0] - b[0];
  return {
    sv: [...snap.sv.entries()].sort(byClient),
    ds: [...snap.ds.clients.entries()].sort(byClient).map(([c, items]) => [c, items.map((i) => [i.clock, i.len])]),
    records: Object.fromEntries(
      ['meta', 'sources', 'notes', 'questions', 'dismissed', 'orders', 'copies'].map((n) => [
        n,
        doc.getMap(n).toJSON(),
      ]),
    ),
    ladder: doc.getArray('ladder').toJSON(),
    blobs: Object.fromEntries(await Promise.all([...files.blobs].map(async ([s, d]) => [s, await sha256(d)]))),
    pagetext: Object.fromEntries(
      await Promise.all(
        files.pagetext.map(async (t) => [`${t.sha}.e${t.extractor}`, await sha256(strToU8(JSON.stringify(t.pages)))]),
      ),
    ),
  };
}

// JSON with object keys sorted, so two equal summaries give equal strings.
export const canonical = (x: unknown) =>
  JSON.stringify(x, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
