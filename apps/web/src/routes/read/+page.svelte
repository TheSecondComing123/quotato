<script lang="ts">
import type { BlobRef, Note } from '@quotato/core/model/types';
import { addBlobRef, createNote, listNotes, readSource } from '@quotato/core/model/ydoc';
import { EXTRACTOR } from '@quotato/core/reader/canonical';
import { checkSelection, type FromReader, type Highlight } from '@quotato/core/reader/protocol';
import { type Reader, startReader } from '#lib/reader.ts';
import { getBytes, getPageText, putPageText, sha256 } from '#lib/storage/files.ts';
import { ProjectSession } from '#lib/storage/project.svelte.ts';
import { strings } from '#lib/strings.ts';
import { page } from '$app/state';

// Throwaway PoC screen (PRD: UI is rebuilt in v1). R7: read an attached PDF and capture notes from it.
type Selection = Extract<FromReader, { type: 'selection' }>;
const projectId = page.url.searchParams.get('p') ?? '';
const sourceId = page.url.searchParams.get('s') ?? '';
const sha = page.url.searchParams.get('b') ?? '';
const session = new ProjectSession(projectId);

let host: HTMLElement | undefined = $state();
let reader: Reader | undefined;
let pages: string[] | undefined = $state(); // stored canonical text, once the live text matched it
let off: keyof typeof strings.captureOff | undefined = $state();
let problem = $state('');
let pending: Selection | undefined = $state();
let printed = $state('');
let received = false; // one page-text result per open, claimed before any await

const ref = $derived(
  session.version >= 0 ? (readSource(session.doc, sourceId)?.blobs[sha] as BlobRef | undefined) : undefined,
);

const hashOf = (p: string[]) => sha256(new TextEncoder().encode(JSON.stringify(p)).buffer as ArrayBuffer);

// On every open the live text is hashed against the stored text (decision 0004). No match, no capture:
// the PoC has no alignment map.
// A read-only tab still checks the text, so saved highlights draw; `off` only stops new notes.
async function onPages(live: string[], complete: boolean) {
  if (received) return;
  received = true;
  if (!complete) {
    off = 'fonts';
    return;
  }
  const stored = await getPageText(projectId, sha, EXTRACTOR);
  const liveHash = await hashOf(live);
  if (!stored) {
    if (session.mode !== 'writer') {
      off = 'readOnly';
      return;
    }
    await putPageText(projectId, sha, EXTRACTOR, live);
    const current = readSource(session.doc, sourceId)?.blobs[sha];
    if (current)
      session.write((doc) =>
        addBlobRef(doc, sourceId, { ...current, pageText: { extractor: EXTRACTOR, sha256: liveHash } }),
      );
  } else if ((await hashOf(stored)) !== liveHash) {
    off = 'changed';
    return;
  }
  pages = live;
  reader?.capture(); // a selection made while the text was being checked was dropped
}

function onSelection(s: Selection) {
  if (!pages || off) return;
  // R7: the quote and its context must be exactly the stored text at those offsets.
  if (!checkSelection(s, pages)) return;
  // The same selection delivered again keeps the draft, and any printed page already typed.
  if (pending && pending.page === s.page && pending.start === s.start && pending.end === s.end) return;
  pending = s;
  printed = String(s.page + (ref?.pageOffset ?? 0));
}

const highlights = (notes: Note[]): Highlight[] =>
  notes.flatMap((n) => {
    const ev = n.evidence;
    const pageSel = ev?.selectors.find((x) => x.type === 'PageSelector');
    const pos = ev?.selectors.find((x) => x.type === 'TextPositionSelector');
    if (ev?.blob !== sha || pageSel?.type !== 'PageSelector' || pageSel.extractor !== EXTRACTOR) return [];
    if (pos?.type !== 'TextPositionSelector') return [];
    return [{ id: n.id, page: pageSel.page, start: pos.start, end: pos.end }];
  });

$effect(() => {
  if (session.version >= 0 && pages && reader) reader.draw(highlights(listNotes(session.doc, sourceId)));
});

function save() {
  const s = pending;
  const current = ref;
  if (!s || !current || !pages || off) return;
  const value = printed.trim() || String(s.page);
  session.write((doc) => {
    // The printed page is confirmed once per file; later notes add the stored offset.
    if (current.pageOffset === undefined && /^-?\d+$/.test(value)) {
      addBlobRef(doc, sourceId, { ...current, pageOffset: Number(value) - s.page });
    }
    createNote(doc, {
      sourceId,
      evidence: {
        quote: s.exact,
        selectors: [
          { type: 'PageSelector', page: s.page, extractor: EXTRACTOR },
          { type: 'TextPositionSelector', start: s.start, end: s.end },
          { type: 'TextQuoteSelector', exact: s.exact, prefix: s.prefix, suffix: s.suffix },
        ],
        locator: { label: 'page', value },
        blob: sha,
      },
    });
  });
  pending = undefined;
}

$effect(() => {
  if (!host) return;
  const el = host;
  let stopped = false;
  (async () => {
    await session.open();
    // Test hook: e2e reads notes and capture state through this.
    Object.assign(window, { quotato: { session, listNotes, state: () => ({ pages: pages?.length, off }) } });
    if (session.mode === 'reader') off = 'readOnly';
    const bytes = await getBytes(projectId, sha);
    if (!bytes) {
      problem = strings.fileMissing;
      return;
    }
    const fail = (e: unknown) => (problem = e instanceof Error ? e.message : String(e));
    const r = await startReader(el, {
      pages: (live, complete) => void onPages(live, complete).catch(fail),
      selection: onSelection,
      error: (m) => (problem = m),
    });
    if (stopped) return r.destroy();
    reader = r;
    r.open(bytes);
  })().catch((e: unknown) => (problem = e instanceof Error ? e.message : String(e)));
  const guard = (e: BeforeUnloadEvent) => {
    if (session.saving > 0) e.preventDefault();
  };
  addEventListener('beforeunload', guard);
  return () => {
    stopped = true;
    removeEventListener('beforeunload', guard);
    reader?.destroy();
    session.close();
  };
});
</script>

<main class="read">
  <p><a href="/?p={projectId}" data-sveltekit-reload>{strings.backToProject}</a></p>
  <h1>{ref?.name ?? strings.openingFile}</h1>
  {#if problem}<p role="alert">{problem}</p>{/if}
  {#if off}<p role="status">{strings.captureOff[off]}</p>{/if}
  {#if session.mode === 'reader'}
    <p role="status">{strings.otherTab} <button onclick={() => session.takeOver().then(() => location.reload())}>{strings.useHere}</button></p>
  {/if}

  <section class="capture" aria-label={strings.selected}>
    {#if pending}
      <blockquote>{pending.exact}</blockquote>
      {#if ref?.pageOffset === undefined}
        <label>{strings.printedPage} <input size="6" bind:value={printed} /></label>
        <small>{strings.printedPageHelp}</small>
      {:else}
        <p>{strings.page} {printed}</p>
      {/if}
      <button onclick={save} disabled={session.mode !== 'writer' || !pages || !!off}>{strings.saveNote}</button>
    {/if}
    {#if session.mode === 'writer'}<p aria-live="polite">{session.saving > 0 ? strings.saving : strings.saved}</p>{/if}
  </section>

  <div class="reader-host" bind:this={host}></div>
</main>

<style>
  .read { display: grid; gap: 8px; }
  .reader-host :global(.reader-frame) { width: 100%; height: 75vh; border: 1px solid #ccc; }
</style>
