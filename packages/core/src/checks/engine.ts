import type * as Y from 'yjs';
import type { ID, Note, Project, Source, StyleId } from '../model/types';
import {
  listNotes,
  listSources,
  readProject,
  readSource,
  setCsl,
  setSourceFields,
  USER,
  withCollections,
} from '../model/ydoc';
import { unescapeText } from '../sources/sanitize';
import type { Need } from './fields';

// Design doc, checks engine. Checks are pure functions over a read-only snapshot; they return findings
// and optional fixes and never write. Finding words live in the app's strings.ts (design: all UI and
// finding text there), keyed by code and field, so a finding carries no message.

export const CHECKFIX = 'checkfix';

export interface Snapshot {
  project: Project;
  sources: Source[];
  notes: Note[];
  dismissed: Record<string, { fingerprint: string }>;
  // Q004: the text of each page a note was captured from, keyed `blob:extractor:page`. Page text lives outside
  // the doc (storage/files.ts), so the app adds it; a snapshot without it leaves Q004 quiet.
  pages?: Record<string, string>;
}

// One CSL variable per patch; undefined removes it. Applied as one transaction (applyFix).
export interface Patch {
  sourceId: ID;
  variable: string;
  value: unknown;
}

export interface Finding {
  code: `Q${string}`;
  targetId: ID;
  field?: string;
  detail?: string; // the value at fault, as written (Q003's platform name)
  related?: ID; // Q009: the source this one repeats
  reason?: string; // which of a check's rules fired, when its words differ (Q005, Q006)
  queue?: string[]; // Q005, Q011 in APA: the words a sentence-case fix lowercases that might be proper nouns (VD7)
  fix?: Patch[];
}

// The design's fieldExpectation(kind, style, field) can't say "pages, unless there's a DOI or URL", so
// the context hands over the whole list of needs for a type instead.
export interface CheckContext {
  style: StyleId;
  required(type: string): Need[];
  knownPlatforms: Set<string>;
  isNhd: boolean;
  pages: Record<string, string>;
}

export type Check =
  | { code: `Q${string}`; level: 'fix' | 'suggest'; scope: 'source'; run(ctx: CheckContext, t: Source): Finding[] }
  | { code: `Q${string}`; level: 'fix' | 'suggest'; scope: 'note'; run(ctx: CheckContext, t: Note): Finding[] }
  | { code: `Q${string}`; level: 'fix' | 'suggest'; scope: 'project'; run(ctx: CheckContext, t: Snapshot): Finding[] };

// Suggest-level findings stay hidden until the student asks for the full check (plan V7). Listed here, not
// read off the checks, so the page needn't load the checks; checks.test.ts holds the list to their levels.
export const SUGGEST = new Set(['Q005', 'Q006', 'Q007', 'Q008', 'Q011']);

const dismissed = (doc: Y.Doc) => doc.getMap<{ fingerprint: string }>('dismissed');

export function snapshot(doc: Y.Doc): Snapshot {
  const sources = withCollections(listSources(doc));
  return {
    project: readProject(doc),
    sources,
    notes: sources.flatMap((s) => listNotes(doc, s.id)),
    dismissed: dismissed(doc).toJSON(),
  };
}

export function run(snap: Snapshot, checks: Check[], ctx: CheckContext): Finding[] {
  const out: Finding[] = [];
  for (const c of checks) {
    if (c.scope === 'source') for (const s of snap.sources) out.push(...c.run(ctx, s));
    else if (c.scope === 'note') for (const n of snap.notes) out.push(...c.run(ctx, n));
    else out.push(...c.run(ctx, snap));
  }
  return out.filter((f) => snap.dismissed[key(f)]?.fingerprint !== fingerprintOf(snap, f.targetId));
}

// R11: a dismissal holds while its target reads the same; any edit to the target brings the finding back.
export function dismiss(doc: Y.Doc, snap: Snapshot, f: Finding) {
  const fingerprint = fingerprintOf(snap, f.targetId);
  if (fingerprint) doc.transact(() => dismissed(doc).set(key(f), { fingerprint }), USER);
}

// A fix is what the student asked for, so its fields become `typed`; origin `checkfix` keeps it undoable. A DOI
// and its dedup key move together, as the form moves them (forms.ts), so a paste of it finds this source.
export function applyFix(doc: Y.Doc, patch: Patch[]) {
  doc.transact(() => {
    for (const p of patch) {
      setCsl(doc, p.sourceId, p.variable, p.value, 'typed');
      const ids = p.variable === 'DOI' ? readSource(doc, p.sourceId)?.ids : undefined;
      if (ids) setSourceFields(doc, p.sourceId, { ids: { ...ids, doi: unescapeText(p.value as string) } });
    }
  }, CHECKFIX);
}

const key = (f: Finding) => `${f.code}:${f.targetId}`;

// What a reader of the citation sees: a source's fields and identifiers, a note's quote and locator.
// Timestamps stay out, so touching a record without changing it keeps the dismissal.
function fingerprintOf(snap: Snapshot, id: ID): string | undefined {
  const s = snap.sources.find((x) => x.id === id);
  if (s) return hash(stable([s.csl, s.ids]));
  const n = snap.notes.find((x) => x.id === id);
  return n && hash(stable([n.evidence?.quote, n.evidence?.locator]));
}

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .filter((k) => o[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

// FNV-1a, 32 bits. ponytail: not a security hash; a collision only keeps one dismissal alive.
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}
