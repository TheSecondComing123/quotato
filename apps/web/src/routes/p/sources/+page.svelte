<script lang="ts">
import { addUnlessKnown } from '@quotato/core/model/dedup';
import {
  emptyForm,
  type FormFields,
  type SpeakerForm,
  saveForm,
  sourceToForm,
  speakerForm,
  speakerFromForm,
} from '@quotato/core/model/forms';
import type { ID, Note, Origin, Source } from '@quotato/core/model/types';
import { createNote, filedUnder, listNotes, listQuestions, readSource } from '@quotato/core/model/ydoc';
import { detect } from '@quotato/core/sources/detect';
import { type PastedEntry, splitBibliography } from '@quotato/core/sources/paste';
import { handoff } from '#lib/handoff.svelte.ts';
import PageBar from '#lib/PageBar.svelte';
import { paste } from '#lib/quickcite.svelte.ts';
import SourceForm from '#lib/SourceForm.svelte';
import SourcePanel from '#lib/SourcePanel.svelte';
import SpeakerFields from '#lib/SpeakerFields.svelte';
import { useSession } from '#lib/session.ts';
import { heading, kindOf, meta, status } from '#lib/sourceRow.ts';
import { sourceList } from '#lib/sources.svelte.ts';
import { strings } from '#lib/strings.ts';
import Button from '#lib/ui/Button.svelte';
import Chip from '#lib/ui/Chip.svelte';
import Dot from '#lib/ui/Dot.svelte';
import Empty from '#lib/ui/Empty.svelte';
import Field from '#lib/ui/Field.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Seg from '#lib/ui/Seg.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import { tooltip } from '#lib/ui/tooltip.ts';

// Sources (ui-plan.md, Sources): the list, its filters, the side panel, and the sheets that add and edit.
const session = useSession();
const list = sourceList(() => session);
const writer = $derived(session.mode === 'writer');

let selected: ID | undefined = $state();
let note = $state(''); // a line for the panel, like "You already have this one."
let show: 'all' | 'primary' | 'secondary' = $state('all');
let answers: ID[] = $state([]);
// A quote's draft lives in its sheet, so a cancelled one never lands on the next source.
type SheetState =
  | { kind: 'add' }
  | { kind: 'form'; id?: ID; form: FormFields }
  | { kind: 'quote'; sourceId: ID; quote: string; page: string; speaker: SpeakerForm }
  | { kind: 'review'; entries: (PastedEntry & { take: boolean })[] };
let sheet: SheetState | undefined = $state();
let pasted = $state('');
let pasteError = $state('');
let importLine = $state('');

const notes: Note[] = $derived(session.version >= 0 ? listNotes(session.doc) : []);
const questions = $derived(session.version >= 0 ? listQuestions(session.doc) : []);
const notesBySource = $derived.by(() => {
  const by = new Map<ID, Note[]>();
  for (const n of notes) by.set(n.sourceId, [...(by.get(n.sourceId) ?? []), n]);
  return by;
});
const notesOf = (id: ID) => notesBySource.get(id) ?? [];
const answered = (id: ID) => new Set(notesOf(id).flatMap((n) => filedUnder(session.doc, n)));
const needsFix = (s: Source) => {
  const ids = new Set([s.id, ...notesOf(s.id).map((n) => n.id)]);
  return list.findings.some((f) => ids.has(f.targetId));
};

const rows = $derived(
  list.sources.filter((s) => (show === 'all' || s.role === show) && answers.every((q) => answered(s.id).has(q))),
);
const current = $derived(rows.find((s) => s.id === selected) ?? rows[0]);
const primary = $derived(list.sources.filter((s) => s.role === 'primary').length);

function select(id: ID, line = '') {
  selected = id;
  note = line;
}

// A source the student just added or pasted opens; the filters clear only if they would hide its row.
function reveal(id: ID, line = '') {
  if (!rows.some((s) => s.id === id)) {
    show = 'all';
    answers = [];
  }
  select(id, line);
}

// The page cursor for a print book: a new quote starts on the page of the last one typed from that book. Last by
// when it was made: notes list in the board's order, which the student changes.
const lastPage = (sourceId: ID) =>
  readSource(session.doc, sourceId)?.csl.type !== 'book'
    ? ''
    : (listNotes(session.doc, sourceId)
        .filter((n) => !n.evidence?.blob && n.evidence?.locator?.label === 'page')
        .sort((a, b) => (a.createdAt !== b.createdAt ? (a.createdAt < b.createdAt ? -1 : 1) : a.id < b.id ? -1 : 1))
        .at(-1)?.evidence?.locator?.value ?? '');
const addQuote = (sourceId: ID) =>
  (sheet = { kind: 'quote', sourceId, quote: '', page: lastPage(sourceId), speaker: speakerForm(undefined) });

// A pasted list, or one entry that isn't an identifier, goes to the review queue (plan V3).
function add(text: string, html?: string) {
  importLine = '';
  const entries = splitBibliography(text, html);
  // A written citation goes to review with its text, even one holding a DOI; a bare identifier is looked up.
  const bare = !/\s/.test(text.trim()) && !!detect(text.trim()); // one identifier, however it was formatted
  const written = !bare && (entries.length > 1 || entries.some((e) => e.csl.title || e.csl.author));
  const r = written ? undefined : paste(session, text);
  if (!r || r.kind === 'none') {
    if (written) {
      sheet = { kind: 'review', entries: entries.map((e) => ({ ...e, take: true })) };
      pasted = '';
      pasteError = '';
    } else pasteError = strings.notAnIdentifier;
    return;
  }
  reveal(r.id, r.kind === 'existing' ? strings.alreadyHave : '');
  pasted = '';
  pasteError = '';
  sheet = undefined;
}

// Home's "Add your first source" box, added here as a paste once this tab can write. A paste for another project,
// from a navigation that didn't land, is dropped.
$effect(() => {
  if (!writer || !handoff.paste) return;
  const { projectId, text, html } = handoff.paste;
  delete handoff.paste;
  if (projectId === session.projectId) add(text, html);
});

function onpaste(e: ClipboardEvent) {
  const text = e.clipboardData?.getData('text/plain');
  if (!text) return;
  e.preventDefault();
  add(text, e.clipboardData?.getData('text/html') || undefined);
}

// What the student pasted is their own words: every field read from it counts as typed. A file's fields
// come from the file.
function addEntries(entries: { csl: PastedEntry['csl']; provenance?: Record<string, Origin> }[]) {
  let added = 0;
  let first: ID | undefined;
  session.write((doc) => {
    for (const e of entries) {
      const r = addUnlessKnown(
        doc,
        e.csl,
        e.provenance ?? Object.fromEntries(Object.keys(e.csl).map((k) => [k, 'typed'])),
      );
      first ??= r.id;
      if (!r.existing) added++;
    }
  });
  importLine = strings.imported(added, entries.length - added);
  sheet = undefined;
  if (first) reveal(first);
}

async function importFile(e: Event & { currentTarget: HTMLInputElement }) {
  const input = e.currentTarget;
  const file = input.files?.[0];
  input.value = '';
  importLine = '';
  if (!file) return;
  // The RIS and BibTeX readers load only when a file is picked.
  const r =
    file.size > 5 * 2 ** 20 ? undefined : (await import('@quotato/core/sources/import')).readImport(await file.text());
  if (!r?.ok) {
    importLine = strings.importFailed;
    return;
  }
  addEntries(r.value);
}

function saveSource(f: FormFields) {
  if (sheet?.kind !== 'form') return;
  const { id, form: opened } = sheet;
  let saved: ID | undefined;
  session.write((doc) => {
    saved = saveForm(doc, f, id, opened);
  });
  if (saved) reveal(saved);
  sheet = undefined;
}

function saveQuote(e: SubmitEvent) {
  e.preventDefault();
  if (sheet?.kind !== 'quote') return;
  const { sourceId } = sheet;
  const words = sheet.quote.trim();
  if (!words) return;
  const page = sheet.page.trim();
  const speaker = speakerFromForm(sheet.speaker);
  session.write((doc) =>
    createNote(doc, {
      sourceId,
      evidence: { quote: words, selectors: [], ...(page && { locator: { label: 'page', value: page } }) },
      ...(speaker && { speaker }),
    }),
  );
  sheet = undefined;
}

const toggle = (q: ID) => (answers = answers.includes(q) ? answers.filter((x) => x !== q) : [...answers, q]);
</script>

<svelte:head><title>{strings.screenTitle(strings.sources)}</title></svelte:head>

{#snippet pasteForm()}
  <form
    class="paste"
    onsubmit={(e) => {
      e.preventDefault();
      add(pasted);
    }}
  >
    <Field label={strings.pasteHere} hideLabel icon="magnifying-glass" placeholder={strings.pasteHere} bind:value={pasted} {onpaste} disabled={!writer} />
    {#if pasteError}<p class="q-hint" role="alert">{pasteError}</p>{/if}
    <div class="alts">
      <label class={['q-btn q-btn--ghost q-btn--sm q-btn--flush q-upload', !writer && 'is-disabled']}>
        <Icon name="upload-simple" />{strings.importFile}
        <input type="file" accept=".json,.ris,.bib,.txt,application/json,application/x-research-info-systems,application/x-bibtex" aria-label={strings.importFile} disabled={!writer} onchange={importFile} />
      </label>
      <Button variant="ghost" size="sm" icon="pencil-simple" flush disabled={!writer} onclick={() => (sheet = { kind: 'form', form: emptyForm('book') })}>
        {strings.fillByHand}
      </Button>
    </div>
    {#if importLine}<p class="q-hint" role="status">{importLine}</p>{/if}
  </form>
{/snippet}

<PageBar title={strings.sources}>
  <Button variant="primary" icon="plus" disabled={!writer} onclick={() => (sheet = { kind: 'add' })}>{strings.addSource}</Button>
</PageBar>

{#if list.sources.length === 0}
  <div class="empty">
    <Empty icon="books" text={strings.sourcesEmpty} />
    {#if sheet?.kind !== 'add'}{@render pasteForm()}{/if}
  </div>
{:else}
  <div class="toolbar">
    <Seg
      label={strings.show}
      options={[
        { value: 'all', label: strings.all },
        { value: 'primary', label: strings.roles.primary },
        { value: 'secondary', label: strings.roles.secondary },
      ]}
      bind:value={show}
    />
    {#if questions.length}
      <div class="q-seg" role="group" aria-label={strings.answers}>
        {#each questions as q (q.id)}
          <button type="button" aria-pressed={answers.includes(q.id)} title={q.text} onclick={() => toggle(q.id)}>
            <Dot colour={q.colour} />Q{q.colour}
          </button>
        {/each}
      </div>
    {/if}
    {#if importLine && !sheet}<p class="imported" role="status">{importLine}</p>{/if}
    <p class="q-caption count">{strings.sourcesCount(list.sources.length, primary, notes.length)}</p>
  </div>

  <div class="layout">
    {#if rows.length}
      <ul class="q-list">
        {#each rows as s (s.id)}
          {@const st = status(s, notesOf(s.id).length, needsFix(s))}
          {@const filed = [...answered(s.id)].map((id) => questions.find((q) => q.id === id)).filter((q) => q !== undefined)}
          {@const file = Object.values(s.blobs)[0]}
          <li class={['q-source', current?.id === s.id && 'is-current']} data-source={s.id}>
            <button type="button" class="q-source__select" aria-current={current?.id === s.id} onclick={() => select(s.id)}>
              <span class="q-kind"><Icon name={kindOf(s).icon} /></span>
              <span class="q-source__main">
                <span class="q-source__title">{heading(s)}</span>
                <span class="q-row__meta">{meta(s)}</span>
              </span>
              <span class="q-source__chips">
                {#each filed.sort((a, b) => a.colour - b.colour) as q (q.id)}<Chip colour={q.colour}>Q{q.colour}</Chip>{/each}
              </span>
              <span class={['q-status', st.tone && `q-status--${st.tone}`]}>
                {#if st.icon}<Icon name={st.icon} />{/if}{st.text}
              </span>
            </button>
            <!-- A PDF source opens to read; any other gets its quotes pasted in (ui-plan.md, Sources that aren't PDFs). -->
            {#if file}
              <a
                class="q-btn q-btn--ghost q-btn--sm q-btn--icon"
                href="/p/read/?id={session.projectId}&source={s.id}&file={file.sha256}"
                aria-label={strings.read}
                {@attach tooltip(strings.read)}
              ><Icon name="highlighter" /></a>
            {:else}
              <Button size="sm" variant="ghost" icon="quotes" label={strings.addQuote} disabled={!writer || s.lookup === 'pending' || s.lookup === 'failed'} onclick={() => addQuote(s.id)} />
            {/if}
          </li>
        {/each}
      </ul>
    {:else}
      <Empty icon="books" text={strings.noneMatch} />
    {/if}
    {#if current}
      <!-- One panel per source, so its page field doesn't carry over to the next. -->
      {#key current.id}
        <SourcePanel
          {session}
          {list}
          source={current}
          notes={notesOf(current.id)}
          note={current.id === selected ? note : ''}
          onedit={() => (sheet = { kind: 'form', id: current.id, form: sourceToForm(current) })}
          onquote={() => addQuote(current.id)}
        />
      {/key}
    {/if}
  </div>
{/if}

<Sheet
  bind:open={() => sheet !== undefined, (open) => !open && (sheet = undefined)}
  title={sheet?.kind === 'form' ? (sheet.id ? strings.editDetails : strings.fillByHand) : sheet?.kind === 'quote' ? strings.addQuote : sheet?.kind === 'review' ? strings.reviewTitle : strings.addSource}
>
  {#if sheet?.kind === 'add'}
    {@render pasteForm()}
  {:else if sheet?.kind === 'form'}
    {#if !writer}<p class="q-hint" role="status">{strings.sheetReadOnly}</p>{/if}
    {@const editing = sheet.id}
    <SourceForm
      initial={sheet.form}
      collections={list.sources
        .filter((s) => s.csl.type === 'collection' && s.id !== editing)
        .map((s) => ({ id: s.id, title: heading(s) }))}
      disabled={!writer}
      onsave={saveSource}
      oncancel={() => (sheet = undefined)}
    />
  {:else if sheet?.kind === 'review'}
    {@const chosen = sheet.entries.filter((e) => e.take)}
    <form
      class="q-form"
      onsubmit={(e) => {
        e.preventDefault();
        addEntries($state.snapshot(chosen));
      }}
    >
      <p class="why">{strings.reviewLede(sheet.entries.length)}</p>
      <ul class="review">
        {#each sheet.entries as e, i (i)}
          {@const read = { csl: { ...e.csl, id: '' } } as Source}
          <li>
            <label class="q-check">
              <input type="checkbox" bind:checked={e.take} />
              <span>{e.text}</span>
            </label>
            <span class="q-caption">{strings.weRead} {heading(read)} · {meta(read)}</span>
          </li>
        {/each}
      </ul>
      <div class="q-form__actions">
        <Button variant="ghost" onclick={() => (sheet = undefined)}>{strings.cancel}</Button>
        <Button variant="primary" type="submit" disabled={!writer || !chosen.length}>{strings.addChosen(chosen.length)}</Button>
      </div>
    </form>
  {:else if sheet?.kind === 'quote'}
    {#if !writer}<p class="q-hint" role="status">{strings.sheetReadOnly}</p>{/if}
    <form class="q-form" onsubmit={saveQuote}>
      <label>{strings.quote}<textarea rows="5" bind:value={sheet.quote} required></textarea></label>
      <label>{strings.quotePage}<input inputmode="numeric" bind:value={sheet.page} /></label>
      <SpeakerFields bind:value={sheet.speaker} />
      <div class="q-form__actions">
        <Button variant="ghost" onclick={() => (sheet = undefined)}>{strings.cancel}</Button>
        <Button variant="primary" type="submit" disabled={!writer}>{strings.addNote}</Button>
      </div>
    </form>
  {/if}
</Sheet>

<style>
  .empty { display: grid; gap: var(--space-4); }
  .paste { display: grid; gap: var(--space-2); width: 100%; max-width: 480px; justify-items: start; }
  .paste > :global(div) { width: 100%; }
  .alts { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-4); }
  .review { display: grid; gap: var(--space-3); margin: 0; padding: 0; list-style: none; }
  /* The checkbox in its own column; the pasted entry and what we read from it share the one beside it. */
  .why { margin: 0; color: var(--ink-2); }
  .review li { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--space-1) var(--space-2); align-items: baseline; }
  .review label { display: contents; }
  .review .q-caption { grid-column: 2; }
  .toolbar { display: flex; align-items: center; gap: var(--space-3); flex-wrap: wrap; }
  .count { margin: 0 0 0 auto; }
  .imported { margin: 0 0 0 auto; font: var(--text-caption); color: var(--verified); }
  .imported + .count { margin-left: 0; }
  .layout { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: var(--space-6); align-items: start; }
  @media (max-width: 1100px) { .layout { grid-template-columns: minmax(0, 1fr); } }
</style>
