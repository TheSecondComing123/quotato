import * as Y from 'yjs';
import type { Source } from '../model/types';
import { listNotes, listQuestions, listSources, readNote, readQuestion, readSource } from '../model/ydoc';

export interface Changes {
  sources: string[]; // titles
  notes: number;
  questions: string[];
  files: string[]; // names
}

export interface MergePreview {
  merged: Y.Doc; // a scratch doc: current with incoming applied
  update: Uint8Array; // what incoming adds to current, as a Yjs update (v1)
  adds: Changes;
  removes: Changes;
  edited: number; // records live on both sides whose fields the merge changes
  same: boolean; // incoming has nothing current doesn't
}

const title = (s: Source) => String(s.csl.title ?? '');
const files = (doc: Y.Doc) =>
  new Map(listSources(doc).flatMap((s) => Object.values(s.blobs).map((b) => [b.sha256, b.name] as const)));

// R13: merging a backup of this project is applying its Yjs state, so either order gives the same doc. What a
// record's deletion on one side does is the CRDT's (a tombstone wins over the other side's edits).
export function mergePreview(current: Y.Doc, incoming: Y.Doc): MergePreview {
  const merged = new Y.Doc();
  Y.applyUpdate(merged, Y.encodeStateAsUpdate(current));
  Y.applyUpdate(merged, Y.encodeStateAsUpdate(incoming));

  const diff = <T>(list: (d: Y.Doc) => T[], key: (x: T) => string) => {
    const before = new Map(list(current).map((x) => [key(x), x]));
    const after = new Map(list(merged).map((x) => [key(x), x]));
    return {
      added: [...after].filter(([k]) => !before.has(k)).map(([, x]) => x),
      removed: [...before].filter(([k]) => !after.has(k)).map(([, x]) => x),
      kept: [...after.keys()].filter((k) => before.has(k)),
    };
  };
  const sources = diff(listSources, (s) => s.id);
  const notes = diff(listNotes, (n) => n.id);
  const questions = diff(listQuestions, (q) => q.id);
  const before = files(current);
  const after = files(merged);

  const same = (read: (d: Y.Doc, id: string) => unknown) => (id: string) =>
    JSON.stringify(read(current, id)) === JSON.stringify(read(merged, id));
  const edited =
    sources.kept.filter((id) => !same(readSource)(id)).length +
    notes.kept.filter((id) => !same(readNote)(id)).length +
    questions.kept.filter((id) => !same(readQuestion)(id)).length;

  return {
    merged,
    update: Y.encodeStateAsUpdate(merged, Y.encodeStateVector(current)),
    adds: {
      sources: sources.added.map(title),
      notes: notes.added.length,
      questions: questions.added.map((q) => q.text),
      files: [...after].filter(([sha]) => !before.has(sha)).map(([, name]) => name),
    },
    removes: {
      sources: sources.removed.map(title),
      notes: notes.removed.length,
      questions: questions.removed.map((q) => q.text),
      files: [...before].filter(([sha]) => !after.has(sha)).map(([, name]) => name),
    },
    edited,
    same: Y.equalSnapshots(Y.snapshot(merged), Y.snapshot(current)),
  };
}
