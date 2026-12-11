import { err, type Result } from '@quotato/core/errors';
import { findByIdentifier } from '@quotato/core/model/dedup';
import type { CslItem, ID, Origin } from '@quotato/core/model/types';
import { createSource, listSources, mergeCsl, readSource, setSourceFields } from '@quotato/core/model/ydoc';
import { detect, type Identifier } from '@quotato/core/sources/detect';
import type { ProjectSession } from './storage/project.svelte.ts';
import { rpc } from './workers/rpc.ts';

type Lookup = Result<{ csl: Omit<CslItem, 'id'>; provenance: Record<string, Origin> }>;

// D9: the lookup worker loads on the first paste, not with the page.
let call: ((req: { identifier: Identifier }) => Promise<Lookup>) | undefined;
const lookupWorker = () =>
  (call ??= rpc<{ identifier: Identifier }, Lookup>(
    new Worker(new URL('./workers/lookup.worker.ts', import.meta.url), { type: 'module' }),
    () => err('R001', 'lookup worker failed to load'),
    () => {
      call = undefined;
    },
  ));

// What a source holds while its lookup runs. The URL the student pasted is theirs: what the page says it is
// (its canonical URL) doesn't replace it.
const START = {
  doi: (doi: string) => ({ csl: { type: 'article-journal' }, ids: { doi } }),
  isbn: (isbn: string) => ({ csl: { type: 'book' }, ids: { isbn: [isbn] } }),
  url: (url: string) => ({
    csl: { type: 'webpage', URL: url },
    provenance: { URL: 'typed' as const },
    ids: { url },
  }),
};

export type PasteResult = { kind: 'none' } | { kind: 'existing' | 'new'; id: ID };

export function paste(session: ProjectSession, text: string): PasteResult {
  const identifier = detect(text);
  if (!identifier) return { kind: 'none' };
  const existing = findByIdentifier(session.doc, identifier);
  if (existing) return { kind: 'existing', id: existing };
  let id = '';
  session.write((doc) => {
    id = createSource(doc, { ...START[identifier.kind](identifier.value), lookup: 'pending' });
  });
  void resolve(session, id, identifier);
  return { kind: 'new', id };
}

// Per session: a source moved to a new project (D11), or a page that closed with its lookup running and
// opened again, gets its own lookup in the new session.
const inFlight = new WeakMap<ProjectSession, Set<ID>>();
// A retry asked for while that source's lookup runs (the browser came back online mid-lookup) runs after it.
const retryAfter = new WeakMap<ProjectSession, Set<ID>>();

// Offline or a network error keeps the source pending for the next retry; any other failure is final
// and offers the manual form.
async function resolve(session: ProjectSession, id: ID, identifier: Identifier) {
  const running = inFlight.get(session) ?? new Set<ID>();
  inFlight.set(session, running);
  const again = retryAfter.get(session) ?? new Set<ID>();
  retryAfter.set(session, again);
  if (running.has(id)) {
    again.add(id);
    return;
  }
  running.add(id);
  // Offline at any point of the lookup, even if back by its end, keeps a network failure pending.
  let dropped = !navigator.onLine;
  const drop = () => {
    dropped = true;
  };
  addEventListener('offline', drop);
  try {
    const r = await lookupWorker()({ identifier }).finally(() => removeEventListener('offline', drop));
    if (session.mode !== 'writer') return;
    if (r.ok) {
      session.write((doc) => {
        mergeCsl(doc, id, r.value.csl, r.value.provenance);
        setSourceFields(doc, id, { lookup: 'done' });
      });
    } else if (!RETRYABLE.has(r.error.code) || (identifier.kind === 'url' && !dropped && navigator.onLine)) {
      // /meta unreachable with the browser online throughout: the server is down, so the page goes to the
      // manual form instead of waiting (plan V2). Offline at any point, it stays pending for the retry.
      session.write((doc) => setSourceFields(doc, id, { lookup: 'failed' }));
    }
  } finally {
    running.delete(id);
    const s = readSource(session.doc, id);
    if (again.delete(id) && session.mode === 'writer' && s?.lookup === 'pending' && !s.deletedAt) {
      void resolve(session, id, identifier);
    }
  }
}

// R001: offline, network or CSP failure. Everything else (not found, bad response) is final.
const RETRYABLE = new Set<string>(['R001']);

// Retried at start and whenever the browser comes back online.
export function retryPending(session: ProjectSession) {
  if (session.mode !== 'writer') return;
  for (const s of listSources(session.doc)) {
    if (s.lookup !== 'pending') continue;
    const identifier = s.ids.doi
      ? ({ kind: 'doi', value: s.ids.doi } as const)
      : s.ids.isbn?.[0]
        ? ({ kind: 'isbn', value: s.ids.isbn[0] } as const)
        : s.ids.url
          ? ({ kind: 'url', value: s.ids.url } as const)
          : undefined;
    if (identifier) void resolve(session, s.id, identifier);
  }
}
