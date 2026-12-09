import { uuidv7 } from '@quotato/core/model/id';
import type { Source } from '@quotato/core/model/types';
import { createSource } from '@quotato/core/model/ydoc';
import { ProjectSession, readTitle } from './storage/project.svelte.ts';

const PREFIX = 'quotato:';
export const QUICK_CITE_KEY = 'quotato:quick-cite';

// Projects are the y-indexeddb databases named quotato:<id>; the hidden Quick cite project is left out.
export async function listProjects(): Promise<{ id: string; title: string }[]> {
  const quick = localStorage.getItem(QUICK_CITE_KEY);
  const ids = (await indexedDB.databases())
    .map((d) => d.name ?? '')
    .filter((n) => n.startsWith(PREFIX) && n !== `${PREFIX}${quick}`)
    .map((n) => n.slice(PREFIX.length))
    .sort()
    .reverse();
  return Promise.all(ids.map(async (id) => ({ id, title: await readTitle(id) })));
}

// Creates a project, optionally with sources moved in from Quick cite (D11). Ids are kept, so a pending
// lookup resumes in the new project when it opens. IndexedDB finishes the writes before it closes.
export async function newProject(title: string, sources: Source[] = []): Promise<string> {
  const session = new ProjectSession(uuidv7(), title);
  await session.open();
  session.write((doc) => {
    for (const s of sources) {
      const { id: _, ...csl } = s.csl;
      createSource(doc, { id: s.id, csl, provenance: s.provenance, ids: s.ids, ...(s.lookup && { lookup: s.lookup }) });
    }
  });
  session.close();
  return session.projectId;
}
