import { type Finding, type Snapshot, snapshot } from '@quotato/core/checks/engine';
import { SUGGEST } from '@quotato/core/checks/rules';
import { noteCopy } from '@quotato/core/cite/note';
import { type ID, parenthetical, type Source, type StyleId } from '@quotato/core/model/types';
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
import { type Locator, MODES, type Mode, type Rendered, render, setItems } from './cite.ts';
import { copyCitation } from './copy.ts';
import { retryPending } from './quickcite.svelte.ts';
import { getPageText } from './storage/files.ts';
import type { ProjectSession } from './storage/project.svelte.ts';

// Q004 reads the text of each page a note was captured from. It lives outside the doc and never changes once
// written, so each file's is read once; one the reader hasn't stored yet is asked for again on the next run.
const texts = new Map<string, string[]>();
async function notedPages(projectId: ID, snap: Snapshot): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const n of snap.notes) {
    const blob = n.evidence?.blob;
    const at = n.evidence?.selectors.find((x) => x.type === 'PageSelector');
    if (!blob || at?.type !== 'PageSelector') continue;
    const file = `${projectId}:${blob}:${at.extractor}`;
    if (!texts.has(file)) {
      const pages = await getPageText(projectId, blob, at.extractor);
      if (pages) texts.set(file, pages);
    }
    const text = texts.get(file)?.[at.page - 1];
    if (text !== undefined) out[`${blob}:${at.extractor}:${at.page}`] = text;
  }
  return out;
}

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
  // Findings come back from the worker a moment after an edit. Until then the last set stays up, so the page
  // doesn't jump, and `checking` is true: Findings turns its buttons off, so a Fix made from older values
  // can't overwrite a newer edit.
  // `failed`: the worker died, so the run has no answer, which isn't the same as no findings.
  let checked: { version: number; run: number; findings: Finding[]; failed: boolean } = $state({
    version: -1,
    run: 0,
    findings: [],
    failed: false,
  });
  // Asking for the full check runs the checks again on the same version: a file's page text stored since, or a
  // worker that died, is picked up.
  let runs = $state(0);

  const style: StyleId = $derived(
    session.version >= 0 && session.mode !== 'loading' ? readProject(session.doc).style : 'mla-9',
  );
  const sources: Source[] = $derived(session.version >= 0 ? listSources(session.doc) : []);
  const copies = $derived(session.version >= 0 && session.mode !== 'loading' ? listCopies(session.doc, style) : []);
  const noted = $derived(new Set(copies.filter((c) => c.mode.startsWith('note')).map((c) => c.sourceId)));
  const current = $derived(checked.findings);
  // Suggestions wait until the student asks for the full check (plan V7); everywhere else sees what to fix.
  const findings = $derived(current.filter((f) => !SUGGEST.has(f.code)));
  const suggestions = $derived(current.filter((f) => SUGGEST.has(f.code)));

  $effect(() => {
    if (session.version < 0 || session.mode === 'loading') return;
    const version = session.version;
    const run = runs;
    let stale = false;
    const snap = snapshot(session.doc);
    // page text that can't be read leaves Q004 quiet, not every check
    notedPages(session.projectId, snap)
      .catch(() => ({}))
      .then((pages) => runChecks({ ...snap, pages }))
      .then((f) => {
        if (!stale) checked = { version, run, findings: f ?? [], failed: !f };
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

  // A saved note as it is now, for every copy of it: its page fixed, who said it added or changed. A deleted
  // note, or a Read selection not saved yet, is none.
  const noteNow = (id: ID) => {
    const n = readNote(session.doc, id);
    return n && !n.deletedAt ? { locator: n.evidence?.locator, speaker: n.speaker } : undefined;
  };

  // Re-render every source whenever the doc or the style changes; the worker sees the whole item set.
  $effect(() => {
    // An item in a collection is cited with the collection's archive; the list and the form keep its own.
    const done = withCollections(sources).filter((s) => s.lookup !== 'pending' && s.lookup !== 'failed');
    const st = style;
    const given = copies
      .filter((c) => (MODES[st] as string[]).includes(c.mode) && done.some((s) => s.id === c.sourceId))
      .flatMap((c) => {
        if (!c.via) return [{ copy: c, speaker: undefined }];
        const now = noteNow(c.via);
        return now ? [{ copy: { ...c, ...(now.locator && { locator: now.locator }) }, speaker: now.speaker }] : [];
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

  // The citation is remembered once the clipboard has taken it. `note` is a note copied with its quote; a saved
  // one is cited with its own page and speaker, the same ones the stale check reads.
  const send = (key: string, id: ID, mode: Mode, given?: Locator, note?: { id: ID; quote?: string }) => {
    const st = style;
    const saved = note && noteNow(note.id);
    const locator = saved ? saved.locator : given;
    const cite = render(st, id, mode, locator, saved?.speaker);
    const quote = note?.quote;
    copyCitation(quote === undefined ? cite : cite.then((c) => noteCopy(st, quote, c))).then(async (b) => {
      copied(key)(b);
      delete choice[id];
      const text = (await cite).text;
      const via = saved && note.id;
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
    get suggestions() {
      return suggestions;
    },
    get checking() {
      return checked.version !== session.version || checked.run !== runs;
    },
    get checkedOnce() {
      return checked.version >= 0;
    },
    get checkFailed() {
      return checked.version === session.version && checked.run === runs && checked.failed;
    },
    recheck() {
      runs++;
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
    // The copy a stale warning offers: the same mode; a note's copy as the note is now.
    recopy(c: Copy) {
      send(`${c.sourceId}:${c.mode}`, c.sourceId, c.mode as Mode, c.locator, c.via ? { id: c.via } : undefined);
    },
    // A note goes out with the in-text citation (MLA, APA) or a Full / Short note (Chicago), the source's default
    // unless `full` says which. A saved note brings its own page and who said it; `locator` is a Read selection's.
    copyNote(
      sourceId: ID,
      noteId: ID,
      quote: string,
      { locator, full }: { locator?: Locator | undefined; full?: boolean | undefined } = {},
    ) {
      const mode: Mode = parenthetical(style) ? 'intext' : (full ?? !isShort(sourceId)) ? 'noteFull' : 'noteShort';
      send(`note:${noteId}`, sourceId, mode, locator, { id: noteId, quote });
    },
  };
}
