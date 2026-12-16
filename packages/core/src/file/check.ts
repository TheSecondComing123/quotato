import * as Y from 'yjs';
import { err, ok, type Result } from '../errors';
import { validateNote, validateProject, validateQuestion, validateSource } from '../model/gen/validate.js';
import { validKey } from '../model/order';
import type { BlobRef, Source } from '../model/types';
import { readNote, readProject, readSource } from '../model/ydoc';
import { MAX_CLIP_BYTES } from '../reader/clip';
import { sanitize } from '../sources/sanitize';
import type { Manifest } from './backup';
import { newerThanApp } from './version';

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
