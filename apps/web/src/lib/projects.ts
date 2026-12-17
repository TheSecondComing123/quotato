import { uuidv7 } from '@quotato/core/model/id';
import type { Source, StyleId } from '@quotato/core/model/types';
import { createProject, createSource } from '@quotato/core/model/ydoc';
import * as Y from 'yjs';
import { writeDoc } from './backup.ts';
import { askPersist, readSummary } from './storage/project.svelte.ts';
import { strings } from './strings.ts';

const PREFIX = 'quotato:';
export const QUICK_CITE_KEY = 'quotato:quick-cite';
const openedKey = (id: string) => `quotato:opened:${id}`;

export type ProjectSummary = {
  id: string;
  title: string;
  sources: number;
  notes: number;
  questions: number;
  opened: number;
  unreadable?: true;
};

// Best effort: a full localStorage costs the list its order, never the project.
export function markOpened(id: string) {
  try {
    localStorage.setItem(openedKey(id), String(Date.now()));
  } catch {}
}

// A UUIDv7 starts with the ms it was made, the "last opened" of a project never opened in this browser.
const made = (id: string) => Number.parseInt(id.replace(/-/g, '').slice(0, 12), 16);

// Projects are the y-indexeddb databases named quotato:<id>; the hidden Quick cite project is left out.
// Most recently opened first.
export async function listProjects(): Promise<ProjectSummary[]> {
  const quick = localStorage.getItem(QUICK_CITE_KEY);
  const ids = (await indexedDB.databases())
    .map((d) => d.name ?? '')
    .filter((n) => n.startsWith(PREFIX) && n !== `${PREFIX}${quick}`)
    .map((n) => n.slice(PREFIX.length));
  const all = await Promise.all(
    ids.map(async (id) => ({
      id,
      // One the browser won't read still shows: opening it offers Open a backup.
      ...(await readSummary(id).catch(() => ({
        title: strings.unreadableProject,
        sources: 0,
        notes: 0,
        questions: 0,
        unreadable: true as const,
      }))),
      opened: Number(localStorage.getItem(openedKey(id))) || made(id),
    })),
  );
  return all.sort((a, b) => b.opened - a.opened);
}

// Creates a project, optionally with sources moved in from Quick cite (D11), and resolves once IndexedDB
// has committed it. Ids are kept, so a pending lookup resumes in the new project when it opens. If the
// browser refuses it, nothing is left behind and this throws, so the caller still has every source.
export async function newProject(
  title: string,
  { sources = [], style = 'mla-9' }: { sources?: Source[]; style?: StyleId } = {},
) {
  const id = uuidv7();
  const doc = new Y.Doc();
  createProject(doc, { id, title, style });
  for (const s of sources) {
    const { id: _, ...csl } = s.csl;
    createSource(doc, { id: s.id, csl, provenance: s.provenance, ids: s.ids, ...(s.lookup && { lookup: s.lookup }) });
  }
  await writeDoc(id, doc);
  askPersist(); // R14: a project's first save here
  return id;
}
