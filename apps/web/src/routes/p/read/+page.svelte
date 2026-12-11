<script lang="ts">
import type { BlobRef, ID, Note, Selector } from '@quotato/core/model/types';
import {
  addBlobRef,
  confirmPages,
  createNote,
  listNotes,
  moveNote,
  readQuestion,
  readSource,
} from '@quotato/core/model/ydoc';
import { anchorOf, reanchor, selectorsAt } from '@quotato/core/reader/anchor';
import { EXTRACTOR } from '@quotato/core/reader/canonical';
import { checkSelection, type FromReader, type Highlight, type Tone } from '@quotato/core/reader/protocol';
import { tick } from 'svelte';
import PageBar from '#lib/PageBar.svelte';
import { type Reader, startReader } from '#lib/reader.ts';
import { useSession } from '#lib/session.ts';
import { getBytes, getPageText, putPageText, sha256 } from '#lib/storage/files.ts';
import { strings } from '#lib/strings.ts';
import { page } from '$app/state';

// Throwaway PoC screen (PRD: UI is rebuilt in v1). R7: read an attached PDF and capture notes from it.
type Selection = Extract<FromReader, { type: 'selection' }>;
const session = useSession();
const projectId = session.projectId;
const sourceId = page.url.searchParams.get('source') ?? '';
// No file named: the source's first one.
const sha = page.url.searchParams.get('file') ?? Object.keys(readSource(session.doc, sourceId)?.blobs ?? {})[0] ?? '';

let host: HTMLElement | undefined = $state();
let reader: Reader | undefined;
let pages: string[] | undefined = $state(); // stored canonical text, once the live text matched it
let off: keyof typeof strings.captureOff | undefined = $state();
let problem = $state('');
let pending: Selection | undefined = $state();
let printed = $state('');
let captureEl: HTMLElement | undefined = $state();
let changing = $state(false);
let moved = new Map<ID, Selector[]>(); // re-anchored this open, for a tab that can't write them
let lost = $state<{ quote: string; page: string | undefined }[]>([]); // this file's notes that re-anchoring couldn't find
let labels: string[] | null = null; // the PDF's own page labels, when it has them // correcting a page numbering already confirmed
let received = false; // one page-text result per open, claimed before any await

const ref = $derived(
  session.version >= 0 ? (readSource(session.doc, sourceId)?.blobs[sha] as BlobRef | undefined) : undefined,
);

const hashOf = (p: string[]) => sha256(new TextEncoder().encode(JSON.stringify(p)).buffer as ArrayBuffer);

// On every open the live text is hashed against the stored text (decision 0004). No match, no capture:
// the PoC has no alignment map.
// A read-only tab still checks the text, so saved highlights draw; `off` only stops new notes.
async function onPages(live: string[], complete: boolean, pageLabels: string[] | null) {
  labels = pageLabels;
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
  } else if ((await hashOf(stored)) !== liveHash) {
    off = 'changed';
    return;
  }
  // A file attached again after it was removed finds its text stored already; its reference gets it back.
  // After an extractor change the reference names the new text, which the notes re-anchored to it need in
  // a backup; an older tab leaves a newer one's text named.
  const current = readSource(session.doc, sourceId)?.blobs[sha];
  if (current && (current.pageText?.extractor ?? -1) < EXTRACTOR && session.mode === 'writer')
    session.write((doc) =>
      addBlobRef(doc, sourceId, { ...current, pageText: { extractor: EXTRACTOR, sha256: liveHash } }),
    );
  pages = live;
  relocate(live);
  reader?.capture(); // a selection made while the text was being checked was dropped
}

// Notes captured under an older extractor are found again in this one's text (design, Re-anchor); a writer
// keeps where they landed. One that can't be found keeps its quote and isn't drawn.
function relocate(live: string[]) {
  const found = new Map<ID, Selector[]>();
  const missing: { quote: string; page: string | undefined }[] = [];
  for (const n of listNotes(session.doc, sourceId)) {
    const ev = n.evidence;
    const pageSel = ev?.selectors.find((x) => x.type === 'PageSelector');
    // Only an older extractor's notes: a tab still on an older one leaves a newer one's notes as they are.
    if (!ev || ev.blob !== sha || pageSel?.type !== 'PageSelector' || pageSel.extractor >= EXTRACTOR) continue;
    const anchor = anchorOf(ev.selectors);
    const placed = anchor && reanchor(live, anchor);
    if (placed) found.set(n.id, selectorsAt(live, placed, EXTRACTOR));
    else missing.push({ quote: ev.quote, page: ev.locator?.label === 'page' ? ev.locator.value : undefined });
  }
  moved = found;
  lost = missing;
  if (found.size && session.mode === 'writer')
    session.write((doc) => {
      for (const [id, selectors] of found) moveNote(doc, id, selectors);
    });
}

function onSelection(s: Selection) {
  if (!pages || off) return;
  // R7: the quote and its context must be exactly the stored text at those offsets.
  if (!checkSelection(s, pages)) return;
  // The same selection delivered again keeps the draft, and any printed page already typed.
  if (pending && pending.page === s.page && JSON.stringify(pending.ranges) === JSON.stringify(s.ranges)) return;
  pending = s;
  // Until the numbering is confirmed, the suggestion is the PDF's printed label for the page ("xii" too).
  const label = labels?.[s.page - 1]?.trim();
  printed = ref?.pageOffset === undefined && label ? label : String(s.page + (ref?.pageOffset ?? 0));
}

const highlights = (notes: Note[]): Highlight[] =>
  notes.flatMap((n) => {
    const ev = n.evidence;
    const selectors = moved.get(n.id) ?? ev?.selectors ?? [];
    const pageSel = selectors.find((x) => x.type === 'PageSelector');
    if (ev?.blob !== sha || pageSel?.type !== 'PageSelector' || pageSel.extractor !== EXTRACTOR) return [];
    const colour = n.primaryQuestionId && readQuestion(session.doc, n.primaryQuestionId)?.colour;
    const tone: Tone = colour && colour <= 3 ? `q${colour as 1 | 2 | 3}` : 'unsorted';
    // One position per range: a passage across a column break has several.
    return selectors.flatMap((x) =>
      x.type === 'TextPositionSelector' ? [{ id: n.id, tone, page: pageSel.page, start: x.start, end: x.end }] : [],
    );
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
    // The printed page is confirmed once per file, and again on a correction; later notes add the stored offset.
    // Only a number confirms the numbering; "xii", or one too long to add exactly, is kept as typed.
    const offset = /^-?\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) - s.page : undefined;
    if (offset !== undefined && offset !== current.pageOffset) confirmPages(doc, sourceId, sha, offset);
    createNote(doc, {
      sourceId,
      evidence: {
        quote: s.exact,
        selectors: [
          { type: 'PageSelector', page: s.page, extractor: EXTRACTOR },
          ...s.ranges.map((r) => ({ type: 'TextPositionSelector' as const, start: r.start, end: r.end })),
          { type: 'TextQuoteSelector', exact: s.exact, prefix: s.prefix, suffix: s.suffix },
        ],
        // A number is stored as one ("012" as "12"), so a later change of numbering finds it.
        locator: { label: 'page', value: offset === undefined ? value : String(Number(value)) },
        blob: sha,
      },
    });
  });
  pending = undefined;
  changing = false;
  // After the capture controls leave the page: Firefox drops focus with the element that held it.
  tick().then(() => reader?.focus());
}

// Taking the project over from another tab: start over, so the text check runs as the writer.
let wasReader = session.mode === 'reader';
$effect(() => {
  if (session.mode === 'writer' && wasReader) location.reload();
  wasReader = session.mode === 'reader';
});

// Apart from the reader below, so losing the lock to another tab turns capture off without reloading the file.
$effect(() => {
  if (session.mode === 'reader') off = 'readOnly';
});

$effect(() => {
  if (!host) return;
  const el = host;
  let stopped = false;
  (async () => {
    // Test hook: e2e reads capture state through this, beside the layout's.
    Object.assign((window as unknown as { quotato: object }).quotato, {
      state: () => ({ pages: pages?.length, off }),
    });
    const bytes = await getBytes(projectId, sha);
    if (!bytes) {
      problem = strings.fileMissing;
      return;
    }
    const fail = (e: unknown) => (problem = e instanceof Error ? e.message : String(e));
    const r = await startReader(el, {
      pages: (live, complete, labels) => void onPages(live, complete, labels).catch(fail),
      selection: onSelection,
      // Enter in the reader opens the capture controls: the page field when it's asked, else Save.
      key: () =>
        tick().then(() => captureEl?.querySelector<HTMLElement>('input, button:not([type="button"])')?.focus()),
      error: (m) => (problem = m),
    });
    if (stopped) return r.destroy();
    reader = r;
    r.open(bytes);
  })().catch((e: unknown) => (problem = e instanceof Error ? e.message : String(e)));
  return () => {
    stopped = true;
    reader?.destroy();
    delete (window as unknown as { quotato: { state?: unknown } }).quotato.state;
  };
});
</script>

<PageBar title={ref?.name ?? strings.pickFile} />
<div class="read">
  {#if problem}<p role="alert">{problem}</p>{/if}
  {#if off}<p role="status">{strings.captureOff[off]}</p>{/if}
  {#if lost.length}
    <div role="status">
      <p>{strings.notesLost(lost.length)}</p>
      <ul>
        {#each lost as { quote, page }}
          <li>{page ? `p. ${page}: ` : ''}{quote.length > 140 ? `${quote.slice(0, 140)}…` : quote}</li>
        {/each}
      </ul>
    </div>
  {/if}

  <section class="capture" aria-label={strings.selected} bind:this={captureEl}>
    {#if pending}
      <blockquote>{pending.exact}</blockquote>
      <form
        onsubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
      {#if ref?.pageOffset === undefined || changing}
        <label>{strings.printedPage} <input size="6" bind:value={printed} /></label>
        <small>{strings.printedPageHelp}</small>
      {:else}
        <p>{strings.page} {printed} <button type="button" onclick={() => (changing = true)}>{strings.changePage}</button></p>
      {/if}
      <button disabled={session.mode !== 'writer' || !pages || !!off}>{strings.saveNote}</button>
      </form>
    {/if}
  </section>

  {#if ref}<div class="reader-host" bind:this={host}></div>{/if}
</div>

<style>
  .read { display: grid; gap: var(--space-2); }
  .reader-host :global(.reader-frame) { width: 100%; height: 75vh; border: 1px solid var(--separator); }
</style>
