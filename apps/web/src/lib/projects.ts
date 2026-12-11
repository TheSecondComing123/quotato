import { uuidv7 } from '@quotato/core/model/id';
import type { Source, StyleId } from '@quotato/core/model/types';
import { createSource, setProjectStyle } from '@quotato/core/model/ydoc';
import { dbName, ProjectSession, readSummary } from './storage/project.svelte.ts';

const PREFIX = 'quotato:';
export const QUICK_CITE_KEY = 'quotato:quick-cite';
const openedKey = (id: string) => `quotato:opened:${id}`;

export type ProjectSummary = { id: string; title: string; sources: number; notes: number; opened: number };

export const markOpened = (id: string) => localStorage.setItem(openedKey(id), String(Date.now()));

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
      ...(await readSummary(id)),
      opened: Number(localStorage.getItem(openedKey(id))) || made(id),
    })),
  );
  return all.sort((a, b) => b.opened - a.opened);
}

// Creates a project, optionally with sources moved in from Quick cite (D11), and resolves once IndexedDB
// has committed it. Ids are kept, so a pending lookup resumes in the new project when it opens. If the
// browser refuses the write, the half-made project is deleted and this throws, so the caller still has
// every source and can try again.
export async function newProject(title: string, { sources = [], style }: { sources?: Source[]; style?: StyleId } = {}) {
  const session = new ProjectSession(uuidv7(), title);
  await session.open();
  let stored = false;
  try {
    session.write((doc) => {
      if (style) setProjectStyle(doc, style);
      for (const s of sources) {
        const { id: _, ...csl } = s.csl;
        createSource(doc, {
          id: s.id,
          csl,
          provenance: s.provenance,
          ids: s.ids,
          ...(s.lookup && { lookup: s.lookup }),
        });
      }
    });
    await session.settled();
    stored = !session.unsaved;
  } finally {
    session.close();
    if (!stored) indexedDB.deleteDatabase(dbName(session.projectId));
  }
  if (!stored) throw new Error('the browser refused to store the new project');
  return session.projectId;
}
