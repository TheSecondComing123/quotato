import { type Finding, snapshot } from '@quotato/core/checks/engine';
import { noteCopy } from '@quotato/core/cite/note';
import type { ID, Source, StyleId } from '@quotato/core/model/types';
import { listSources, readProject, withCollections } from '@quotato/core/model/ydoc';
import { runChecks } from './checks.ts';
import { type Locator, MODES, type Mode, type Rendered, render, setItems } from './cite.ts';
import { copyCitation } from './copy.ts';
import { retryPending } from './quickcite.svelte.ts';
import type { ProjectSession } from './storage/project.svelte.ts';

// A session's sources with their rendered citations, findings and copy state. Quick cite and the Sources
// screen share it; call it while a component initialises, since it registers that component's effects.
export function sourceList(get: () => ProjectSession) {
  const session = $derived(get());
  let rendered: Record<ID, Partial<Record<Mode, Rendered>>> = $state({});
  // Chicago: a source's first copy is a Full note, later ones Short.
  const short: Record<ID, boolean> = $state({});
  let copiedKey = $state('');
  // Findings come back from the worker a moment after an edit. Only the set made from the current version
  // shows, so a Fix made from older values can't overwrite a newer edit.
  let checked: { version: number; findings: Finding[] } = $state({ version: -1, findings: [] });

  const style: StyleId = $derived(
    session.version >= 0 && session.mode !== 'loading' ? readProject(session.doc).style : 'mla-9',
  );
  const sources: Source[] = $derived(session.version >= 0 ? listSources(session.doc) : []);
  const findings = $derived(checked.version === session.version ? checked.findings : []);

  $effect(() => {
    if (session.version < 0 || session.mode === 'loading') return;
    const version = session.version;
    let stale = false;
    runChecks(snapshot(session.doc)).then((f) => {
      if (!stale) checked = { version, findings: f ?? [] };
    });
    return () => {
      stale = true;
    };
  });

  $effect(() => {
    if (session.mode === 'writer') retryPending(session);
    const online = () => retryPending(session);
    addEventListener('online', online);
    return () => removeEventListener('online', online);
  });

  // Re-render every source whenever the doc or the style changes; the worker sees the whole item set.
  $effect(() => {
    // An item in a collection is cited with the collection's archive; the list and the form keep its own.
    const done = withCollections(sources).filter((s) => s.lookup !== 'pending' && s.lookup !== 'failed');
    const st = style;
    let stale = false;
    (async () => {
      await setItems(
        st,
        done.map((s) => s.csl),
      );
      const next: typeof rendered = {};
      for (const s of done) {
        const modes: Partial<Record<Mode, Rendered>> = {};
        for (const m of MODES[st]) modes[m] = await render(st, s.id, m);
        next[s.id] = modes;
      }
      if (!stale) rendered = next;
    })();
    return () => {
      stale = true;
    };
  });

  // Test hook: e2e reads the bytes the last copy wrote.
  const copied = (key: string) => (b: Rendered) => {
    Object.assign(window, { quotato: { ...(window as unknown as { quotato?: object }).quotato, lastCopy: b } });
    copiedKey = key;
    setTimeout(() => {
      if (copiedKey === key) copiedKey = '';
    }, 1500);
  };

  return {
    get style() {
      return style;
    },
    get sources() {
      return sources;
    },
    get rendered() {
      return rendered;
    },
    get findings() {
      return findings;
    },
    get copiedKey() {
      return copiedKey;
    },
    short,
    copy(id: ID, mode: Mode, page?: string) {
      const locator: Locator | undefined =
        page && mode !== 'entry' && mode !== 'bibliography' ? { label: 'page', value: page } : undefined;
      copyCitation(render(style, id, mode, locator)).then(copied(`${id}:${mode}`));
      if (mode === 'noteFull') short[id] = true;
    },
    // A note goes out with the in-text citation (MLA) or the current Full / Short note (Chicago).
    copyNote(sourceId: ID, noteId: ID, quote: string, locator?: Locator) {
      const mode: Mode = style === 'mla-9' ? 'intext' : short[sourceId] ? 'noteShort' : 'noteFull';
      const st = style;
      copyCitation(render(st, sourceId, mode, locator).then((c) => noteCopy(st, quote, c))).then(
        copied(`note:${noteId}`),
      );
      if (mode === 'noteFull') short[sourceId] = true;
    },
  };
}
