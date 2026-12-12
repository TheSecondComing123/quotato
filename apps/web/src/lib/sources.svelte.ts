import { type Finding, snapshot } from '@quotato/core/checks/engine';
import { noteCopy } from '@quotato/core/cite/note';
import type { ID, Source, StyleId } from '@quotato/core/model/types';
import {
  type Copy,
  listCopies,
  listSources,
  readNote,
  readProject,
  rememberCopy,
  withCollections,
} from '@quotato/core/model/ydoc';
import { runChecks } from './checks.ts';
import { type Locator, MODES, type Mode, type Rendered, render, type Speaker, setItems } from './cite.ts';
import { copyCitation } from './copy.ts';
import { retryPending } from './quickcite.svelte.ts';
import type { ProjectSession } from './storage/project.svelte.ts';

// A session's sources with their rendered citations, findings and copy state. Quick cite and the Sources
// screen share it; call it while a component initialises, since it registers that component's effects.
export function sourceList(get: () => ProjectSession) {
  const session = $derived(get());
  let rendered: Record<ID, Partial<Record<Mode, Rendered>>> = $state({});
  // Chicago: Full until one of the source's notes has been copied; a choice made here holds until the next copy.
  const choice: Record<ID, boolean> = $state({});
  // Copies whose citation now renders differently (a new source disambiguates it, a field was edited).
  let stale: Record<ID, { copy: Copy; now: string }[]> = $state.raw({});
  let copiedKey = $state('');
  // Findings come back from the worker a moment after an edit. Only the set made from the current version
  // shows, so a Fix made from older values can't overwrite a newer edit.
  let checked: { version: number; findings: Finding[] } = $state({ version: -1, findings: [] });

  const style: StyleId = $derived(
    session.version >= 0 && session.mode !== 'loading' ? readProject(session.doc).style : 'mla-9',
  );
  const sources: Source[] = $derived(session.version >= 0 ? listSources(session.doc) : []);
  const copies = $derived(session.version >= 0 && session.mode !== 'loading' ? listCopies(session.doc, style) : []);
  const noted = $derived(new Set(copies.filter((c) => c.mode.startsWith('note')).map((c) => c.sourceId)));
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
    // A note's copy is checked against the note as it is now: its page fixed, who said it added or changed.
    const given = copies
      .filter((c) => (MODES[st] as string[]).includes(c.mode) && done.some((s) => s.id === c.sourceId))
      .flatMap((c) => {
        if (!c.via) return [{ copy: c, speaker: undefined }];
        const n = readNote(session.doc, c.via);
        if (!n || n.deletedAt) return [];
        return [{ copy: { ...c, ...(n.evidence?.locator && { locator: n.evidence.locator }) }, speaker: n.speaker }];
      });
    let gone = false;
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
      const changed: typeof stale = {};
      for (const { copy: c, speaker } of given) {
        const now = (await render(st, c.sourceId, c.mode as Mode, c.locator, speaker)).text;
        if (now !== c.text) changed[c.sourceId] = [...(changed[c.sourceId] ?? []), { copy: c, now }];
      }
      if (!gone) {
        rendered = next;
        stale = changed;
      }
    })();
    return () => {
      gone = true;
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

  // The citation is remembered once the clipboard has taken it. `note` is a note copied with its quote, and
  // the stub of who said it when it's an indirect quote.
  type Copied = { id: ID; quote?: string; speaker?: Speaker | undefined };
  const send = (key: string, id: ID, mode: Mode, locator?: Locator, note?: Copied) => {
    const st = style;
    const cite = render(st, id, mode, locator, note?.speaker);
    const quote = note?.quote;
    copyCitation(quote === undefined ? cite : cite.then((c) => noteCopy(st, quote, c))).then(async (b) => {
      copied(key)(b);
      delete choice[id];
      const text = (await cite).text;
      // a Read selection not saved yet is no note
      const via = note && readNote(session.doc, note.id) ? note.id : undefined;
      if (session.mode === 'writer')
        session.write((doc) =>
          rememberCopy(doc, { sourceId: id, style: st, mode, ...(locator && { locator }), ...(via && { via }), text }),
        );
    });
  };
  const isShort = (id: ID) => choice[id] ?? noted.has(id);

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
    get stale() {
      return stale;
    },
    isShort,
    setShort(id: ID, short: boolean) {
      choice[id] = short;
    },
    copy(id: ID, mode: Mode, page?: string) {
      const locator: Locator | undefined =
        page && mode !== 'entry' && mode !== 'bibliography' ? { label: 'page', value: page } : undefined;
      send(`${id}:${mode}`, id, mode, locator);
    },
    // The copy a stale warning offers: the same mode, and the locator as the warning resolved it.
    recopy(c: Copy) {
      const note = c.via ? { id: c.via, speaker: readNote(session.doc, c.via)?.speaker } : undefined;
      send(`${c.sourceId}:${c.mode}`, c.sourceId, c.mode as Mode, c.locator, note);
    },
    // A note goes out with the in-text citation (MLA) or a Full / Short note (Chicago), the source's default
    // unless `full` says which; a quote someone else said is cited through the source (`speaker`).
    copyNote(
      sourceId: ID,
      noteId: ID,
      quote: string,
      {
        locator,
        full,
        speaker,
      }: { locator?: Locator | undefined; full?: boolean | undefined; speaker?: Speaker | undefined } = {},
    ) {
      const mode: Mode = style === 'mla-9' ? 'intext' : (full ?? !isShort(sourceId)) ? 'noteFull' : 'noteShort';
      send(`note:${noteId}`, sourceId, mode, locator, { id: noteId, quote, speaker });
    },
  };
}
