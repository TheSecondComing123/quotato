<script lang="ts">
import { type SpeakerForm, speakerForm, speakerFromForm } from '@quotato/core/model/forms';
import type { ID, Note, Question, Source } from '@quotato/core/model/types';
import { createNote, fileNote } from '@quotato/core/model/ydoc';
import { untrack } from 'svelte';
import PageBar from '#lib/PageBar.svelte';
import SpeakerFields from '#lib/SpeakerFields.svelte';
import { LARGE, TINY, tierOf } from '#lib/scale.ts';
import { useSession } from '#lib/session.ts';
import { heading, kindOf, shortName } from '#lib/sourceRow.ts';
import { strings } from '#lib/strings.ts';
import ThinkingSheet from '#lib/ThinkingSheet.svelte';
import Button from '#lib/ui/Button.svelte';
import Chip from '#lib/ui/Chip.svelte';
import Empty from '#lib/ui/Empty.svelte';
import Facets, { type Facet } from '#lib/ui/Facets.svelte';
import Field from '#lib/ui/Field.svelte';
import Icon from '#lib/ui/Icon.svelte';
import Menu from '#lib/ui/Menu.svelte';
import { setOpen } from '#lib/ui/prefs.svelte.ts';
import Scope from '#lib/ui/Scope.svelte';
import Seg from '#lib/ui/Seg.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import Summary from '#lib/ui/Summary.svelte';
import ViewMenu from '#lib/ui/ViewMenu.svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import {
  type Board,
  boardOf,
  bySource,
  byQuestion as bySourceQuestions,
  counts,
  type Filters,
  type NoteGroup,
  narrow,
  noFilters,
  type Sort,
  type SourceRow,
  sorted,
  sourceRows,
  sourcesOf,
} from './board.ts';
import Cards from './Cards.svelte';
import { cut } from './clamp.ts';
import { Notes } from './ctx.svelte.ts';
import Dock from './Dock.svelte';
import SourceList from './SourceList.svelte';

// Notes: three levels of one screen (docs: the redesign plan, Notes). The map of questions; one question's notes,
// grouped by source; and, on the other axis, the sources that have notes and one source's notes by question. A
// small project skips the map and shows every note, grouped by question. ?q= is a question (or "unsorted"); ?by=source
// is the sources axis, and &source= one source.
const session = useSession();
const writer = $derived(session.mode === 'writer');
const board = $derived<Board | undefined>(session.version >= 0 ? boardOf(session.doc) : undefined);
const ctx = new Notes(
  () => session,
  () => board,
);

type View =
  | { kind: 'map' }
  | { kind: 'all' }
  | { kind: 'question'; question: Question | null }
  | { kind: 'sources' }
  | { kind: 'source'; source: Source };
const by = $derived(page.url.searchParams.get('by') === 'source' ? 'source' : 'question');
const view = $derived.by((): View | undefined => {
  if (!board) return undefined;
  const q = page.url.searchParams.get('q');
  if (by === 'source') {
    const source = board.sources.get(page.url.searchParams.get('source') ?? '');
    return source ? { kind: 'source', source } : { kind: 'sources' };
  }
  if (q === 'unsorted') return { kind: 'question', question: null };
  const question = board.questions.find((x) => x.id === q);
  if (question) return { kind: 'question', question };
  return board.total > TINY && board.questions.length ? { kind: 'map' } : { kind: 'all' };
});

const base = $derived(`/p/notes/?id=${session.projectId}`);
const hrefQuestion = (id: ID) => `${base}&q=${id}`;
const hrefSource = (id: ID) => `${base}&by=source&source=${id}`;
const sourcesAxis = $derived(`${base}&by=source`);
const setBy = (v: 'question' | 'source') => goto(v === 'source' ? sourcesAxis : base);

// What is looked at now, narrowed by the search and the facets.
let query = $state('');
let filters = $state<Filters>(noFilters());
let grouping = $state<'source' | 'none'>();
let sort = $state<Sort>('order');
let listGroup = $state<'none' | 'kind'>('none');
let listSort = $state<'most' | 'title'>('most');
let thinking = $state<Note>();

const viewKey = $derived(
  view?.kind === 'question'
    ? `q:${view.question?.id ?? 'unsorted'}`
    : view?.kind === 'source'
      ? `s:${view.source.id}`
      : (view?.kind ?? ''),
);
// A new place starts clean: nothing searched, filtered or ticked.
$effect.pre(() => {
  void viewKey;
  untrack(() => {
    query = '';
    filters = noFilters();
    ctx.reset();
  });
});

const all = $derived.by((): Note[] => {
  if (!board || !view) return [];
  if (view.kind === 'question') return view.question ? (board.byQuestion.get(view.question.id) ?? []) : board.unsorted;
  if (view.kind === 'source') return [...board.notes.values()].filter((n) => n.sourceId === view.source.id);
  return [...board.notes.values()];
});
const tier = $derived(tierOf(all.length));
const shown = $derived(board ? narrow(all, board.sources, query, filters) : []);
const narrowed = $derived(query.trim() !== '' || Object.values(filters).some((v) => v.length));
// Unsorted is a queue to file from, so it is a plain run of cards until the student groups it.
const grouped = $derived(
  grouping ?? (tier === 'tiny' || (view?.kind === 'question' && !view.question) ? 'none' : 'source'),
);
const flat = $derived(
  view?.kind === 'question' ? grouped === 'none' : view?.kind === 'all' && !board?.questions.length,
);
const groups = $derived.by((): NoteGroup[] => {
  if (!board || !view) return [];
  if (view.kind === 'question')
    return grouped === 'source'
      ? bySource(shown, board.sources, sort)
      : [{ key: 'all', label: '', notes: sorted(shown, sort) }];
  if (view.kind === 'all' && !board.questions.length) return [{ key: 'all', label: '', notes: sorted(shown, sort) }];
  return view.kind === 'all' || view.kind === 'source' ? bySourceQuestions(shown, board, sort) : [];
});
const scope = $derived(viewKey || 'all');
const questionOf = $derived(view?.kind === 'question' ? (view.question?.id ?? null) : undefined);
// What a ticked card moves from: the question shown, or from wherever it is.
$effect.pre(() => {
  ctx.bulk = view?.kind === 'question' ? (view.question?.id ?? null) : 'any';
});

const facets = $derived.by((): Facet[] => {
  if (!board || view?.kind !== 'question') return [];
  const s = board.sources;
  const sourceIds = [...new Set(all.map((n) => n.sourceId))];
  const types = [...new Set(sourceIds.map((id) => s.get(id)?.csl.type ?? ''))];
  const of = (key: keyof Filters) => counts(narrow(all, s, query, filters, key), s, key);
  const [src, kind, thought] = [of('source'), of('kind'), of('thinking')];
  return [
    {
      key: 'source',
      label: strings.filterSource,
      options: sourceIds
        .map((id) => ({ value: id, label: shortName(s.get(id)), count: src.get(id) ?? 0 }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    },
    {
      key: 'kind',
      label: strings.filterKind,
      options: types
        .map((t) => ({ value: t, label: strings.kindLabels[t] ?? strings.otherKind, count: kind.get(t) ?? 0 }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    },
    {
      key: 'thinking',
      label: strings.filterThinking,
      options: [
        { value: 'written', label: strings.thinkingWritten, count: thought.get('written') ?? 0 },
        { value: 'none', label: strings.thinkingNone, count: thought.get('none') ?? 0 },
      ],
    },
  ];
});
const tags = $derived.by(() => {
  const out: { key: string; label: string }[] = query.trim() ? [{ key: 'query', label: `“${query.trim()}”` }] : [];
  for (const f of facets)
    for (const v of filters[f.key as keyof Filters] ?? [])
      out.push({ key: `${f.key}:${v}`, label: f.options.find((o) => o.value === v)?.label ?? v });
  return out;
});
function removeTag(key: string) {
  if (key === 'query') {
    query = '';
    return;
  }
  const [facet, ...rest] = key.split(':') as [keyof Filters, ...string[]];
  const value = rest.join(':');
  filters = { ...filters, [facet]: filters[facet].filter((v) => v !== value) };
}
const clearAll = () => {
  query = '';
  filters = noFilters();
};

const reorder = $derived(sort === 'order');
const startsOpen = (i: number) => view?.kind !== 'question' || all.length <= LARGE || i < 3;
function foldAll(open: boolean) {
  setOpen(
    'notes',
    groups.map((g) => `${scope}:${g.key}`),
    open,
  );
}

// The map: Unsorted, then a tile for each question.
const tiles = $derived(
  (board?.questions ?? []).map((q) => {
    const ns = board?.byQuestion.get(q.id) ?? [];
    return { q, count: ns.length, from: sourcesOf(ns) };
  }),
);
const mapParts = $derived([
  ...(board?.unsorted.length ? [{ key: 'unsorted', label: strings.unsorted, count: board.unsorted.length }] : []),
  ...tiles.map((t) => ({ key: t.q.id, label: `Q${t.q.colour}`, count: t.count, colour: t.q.colour })),
]);
const unfiled = $derived(board?.questions.length && board.unsorted.length ? board.unsorted.length : 0);
const needs = $derived(unfiled ? [{ key: 'unsorted', text: strings.notUnderQuestion(unfiled), count: unfiled }] : []);
const openQuestion = (key: string) => goto(hrefQuestion(key));

// The sources axis: sources that have notes, each a light row.
const rows = $derived(board && (view?.kind === 'sources' || view?.kind === 'source') ? sourceRows(board) : []);
const rowGroups = $derived.by(() => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const keep = (r: SourceRow) => words.every((w) => `${r.title} ${r.caption}`.toLowerCase().includes(w));
  const order = (a: SourceRow, b: SourceRow) =>
    listSort === 'most' ? b.notes - a.notes || a.title.localeCompare(b.title) : a.title.localeCompare(b.title);
  const live = rows.filter(keep);
  if (listGroup === 'none') return [{ key: 'all', label: '', rows: [...live].sort(order) }];
  const kinds = new Map<string, { key: string; label: string; rows: SourceRow[] }>();
  for (const r of live) {
    const g = kinds.get(r.source.csl.type) ?? { key: r.source.csl.type, label: kindOf(r.source).label, rows: [] };
    g.rows.push(r);
    kinds.set(r.source.csl.type, g);
  }
  return [...kinds.values()]
    .sort((a, b) => a.label.localeCompare(b.label))
    .map((g) => ({ ...g, rows: g.rows.sort(order) }));
});
const withoutNotes = $derived(board ? board.sources.size - rows.length : 0);

// A heading that runs past six lines, or a source's long title past three, is cut with Show more.
let headCut = $state(false);
let headWhole = $state(false);
$effect.pre(() => {
  void viewKey;
  untrack(() => (headWhole = false));
});
const readFile = (s: Source) => Object.values(s.blobs).find((b) => b.mime === 'application/pdf')?.sha256;
const fileLink = (s: Source) => {
  const sha = readFile(s);
  return sha ? `/p/read/?id=${session.projectId}&source=${s.id}&file=${sha}` : undefined;
};
const sourceLink = (s: Source) => `/p/sources/?id=${session.projectId}&source=${s.id}`;

const searchLabel = $derived(view?.kind === 'sources' ? strings.searchSources : strings.searchNotes);
const searchable = $derived(
  view?.kind === 'sources'
    ? rows.length > TINY
    : (view?.kind === 'question' || view?.kind === 'source') && tier !== 'tiny',
);

// New note: a typed quote with an optional page and who said it, or the student's own paraphrase; from a question or
// a source, filed or taken from there.
let sheet = $state<{
  sourceId: ID;
  quote: string;
  page: string;
  speaker: SpeakerForm;
  thinking: string;
  question?: ID | undefined;
}>();
const newNote = () =>
  (sheet = {
    sourceId: (view?.kind === 'source' ? view.source.id : [...(board?.sources.keys() ?? [])][0]) ?? '',
    quote: '',
    page: '',
    speaker: speakerForm(undefined),
    thinking: '',
    question: view?.kind === 'question' ? (view.question?.id ?? undefined) : undefined,
  });

function saveNote(e: SubmitEvent) {
  e.preventDefault();
  if (!sheet || !writer) return;
  const { sourceId, question } = sheet;
  const [quote, page, thinking] = [sheet.quote, sheet.page, sheet.thinking].map((v) => v.trim());
  if (!sourceId || (!quote && !thinking)) return;
  const speaker = quote ? speakerFromForm(sheet.speaker) : undefined;
  session.write((doc) => {
    const id = createNote(doc, {
      sourceId,
      ...(quote && {
        evidence: { quote, selectors: [], ...(page && { locator: { label: 'page' as const, value: page } }) },
      }),
      ...(speaker && { speaker }),
      ...(thinking && {
        thinking: { kind: quote ? ('idea' as const) : ('paraphrase' as const), text: thinking, blind: false },
      }),
    });
    if (question) fileNote(doc, id, question);
  });
  sheet = undefined;
}

const moveSelected = (to: ID | null) => ctx.move([...ctx.selected], ctx.bulk, to);
</script>

<svelte:head><title>{strings.screenTitle(strings.notes)}</title></svelte:head>
<svelte:window
  onkeydown={(e) => {
    if (e.key === 'Escape' && ctx.selected.size && !document.querySelector(':popover-open, dialog[open]')) ctx.selected.clear();
  }}
/>

<PageBar
  title={view?.kind === 'question'
    ? view.question
      ? `Q${view.question.colour}`
      : strings.unsorted
    : view?.kind === 'source'
      ? shortName(view.source)
      : strings.notes}
  screen={view?.kind === 'question'
    ? { label: strings.notes, href: base }
    : view?.kind === 'source'
      ? { label: strings.notes, href: sourcesAxis }
      : undefined}
>
  <Button variant="primary" icon="plus" disabled={!writer || !board?.sources.size} onclick={newNote}>
    {strings.newNote}
  </Button>
</PageBar>

{#snippet toolbar()}
  <div class="q-toolbar">
    <Seg
      label={strings.notesBy}
      bind:value={() => by, setBy}
      options={[
        { value: 'question', label: strings.axisQuestions },
        { value: 'source', label: strings.axisSources },
      ]}
    />
    {#if searchable}
      <Field class="q-toolbar__search" hideLabel label={searchLabel} placeholder={searchLabel} icon="magnifying-glass" bind:value={query} />
    {/if}
    <div class="q-toolbar__end">
      {#if ctx.selected.size}
        <span class="q-toolbar__picked" role="status">{strings.noteSelected(ctx.selected.size)}</span>
        <Menu
          label={strings.moveToLabel}
          align="end"
          lazy
          items={[undefined, ...(board?.questions ?? [])].map((q) => ({
            label: strings.moveTo(q ? `Q${q.colour}: ${q.text}` : strings.unsorted),
            disabled: !writer || (ctx.bulk !== 'any' && ctx.bulk === (q?.id ?? null)),
            onselect: () => moveSelected(q?.id ?? null),
          }))}
        >
          {#snippet trigger(props)}
            <Button {...props} icon="caret-down">{strings.moveToLabel}</Button>
          {/snippet}
        </Menu>
        <Button variant="ghost" onclick={() => ctx.selected.clear()}>{strings.clearSelection}</Button>
      {:else if view?.kind === 'question' && tier !== 'tiny'}
        <Facets
          {facets}
          bind:selected={() => filters as Record<string, string[]>, (v) => (filters = { ...noFilters(), ...v })}
        />
        <ViewMenu
          group={{
            options: [
              { value: 'source', label: strings.groupSource },
              { value: 'none', label: strings.groupNone },
            ],
            value: grouped,
            onpick: (v) => (grouping = v),
          }}
          sort={{
            options: [
              { value: 'order', label: strings.sortOrder },
              { value: 'page', label: strings.sortPage },
              { value: 'newest', label: strings.sortNewest },
              { value: 'oldest', label: strings.sortOldest },
            ],
            value: sort,
            onpick: (v) => (sort = v),
          }}
          onfold={grouped === 'source' ? foldAll : undefined}
        />
      {:else if view?.kind === 'source' && tier !== 'tiny'}
        <ViewMenu
          sort={{
            options: [
              { value: 'order', label: strings.sortOrder },
              { value: 'page', label: strings.sortPage },
              { value: 'newest', label: strings.sortNewest },
              { value: 'oldest', label: strings.sortOldest },
            ],
            value: sort,
            onpick: (v) => (sort = v),
          }}
          onfold={foldAll}
        />
      {:else if view?.kind === 'sources'}
        <ViewMenu
          group={{
            options: [
              { value: 'none', label: strings.groupNone },
              { value: 'kind', label: strings.groupKind },
            ],
            value: listGroup,
            onpick: (v) => (listGroup = v),
          }}
          sort={{
            options: [
              { value: 'most', label: strings.sortMostNotes },
              { value: 'title', label: strings.sortTitle },
            ],
            value: listSort,
            onpick: (v) => (listSort = v),
          }}
          onfold={listGroup === 'kind'
            ? (open) =>
                setOpen(
                  'notes',
                  rowGroups.map((g) => `sources:${g.key}`),
                  open,
                )
            : undefined}
        />
      {/if}
    </div>
    {#if ctx.dragging}<Dock {ctx} />{/if}
  </div>
{/snippet}

{#snippet scopeLine()}
  <Scope
    shown={shown.length}
    total={all.length}
    noun={strings.noteNoun}
    filters={tags}
    onremove={removeTag}
    onclear={clearAll}
  />
{/snippet}

{#snippet headLead(g: NoteGroup)}
  {#if g.question}<Chip colour={g.question.colour}>Q{g.question.colour}</Chip>{/if}
{/snippet}

{#snippet headAside(g: NoteGroup)}
  {#if g.source}
    {@const file = fileLink(g.source)}
    <span class="q-group__sub">{heading(g.source)}</span>
    <a class="q-btn q-btn--ghost q-btn--sm" href={sourceLink(g.source)}>{strings.openSource}</a>
    {#if file}<a class="q-btn q-btn--ghost q-btn--sm" href={file}>{strings.read}</a>{/if}
  {/if}
{/snippet}

{#snippet empty(text: string)}
  <Empty icon="tray" {text} />
{/snippet}

{#if board && view}
  {#if board.total === 0 && view.kind !== 'question'}
    <div>
      <Empty icon="note" text={board.sources.size ? strings.noNotesYetHere : strings.noNotesNeedSource} />
      <a class="q-btn q-btn--secondary" href={`/p/sources/?id=${session.projectId}`}>
        {board.sources.size ? strings.openToRead : strings.addSource}
      </a>
    </div>
  {:else if view.kind === 'map' || view.kind === 'all'}
    <Summary
      total={board.total}
      noun={strings.noteNoun}
      also={strings.fromSources(board.from)}
      {needs}
      parts={mapParts}
      partsLabel={strings.notesByQuestion}
      onneed={openQuestion}
      onpart={openQuestion}
    />
    {@render toolbar()}
    {#if view.kind === 'map'}
      <div class="q-tiles">
        <a class="q-tile q-tile--unsorted" data-tile="unsorted" href={hrefQuestion('unsorted')}>
          <Chip>{strings.unsorted}</Chip>
          {#if board.unsorted.length}
            <b class="q-tile__n">{board.unsorted.length}</b>
            <span class="q-tile__text">{strings.fileThem}</span>
          {:else}
            <span class="q-tile__text">{strings.everythingFiled}</span>
          {/if}
        </a>
        {#each tiles as t (t.q.id)}
          <a class="q-tile" data-tile={t.q.id} href={hrefQuestion(t.q.id)}>
            <Chip colour={t.q.colour}>Q{t.q.colour}</Chip>
            <span class="q-tile__text">{t.q.text}</span>
            <span class="q-tile__meta">{t.count ? strings.notesFromSources(t.count, t.from) : strings.tileEmpty}</span>
          </a>
        {/each}
      </div>
    {:else}
      <div class="q-notes">
        <Cards {groups} {ctx} {scope} {flat} {reorder} {narrowed} onthinking={(n) => (thinking = n)} {headLead} />
      </div>
    {/if}
  {:else if view.kind === 'question' || view.kind === 'source'}
    {@const q = view.kind === 'question' ? view.question : undefined}
    <header class="q-qhead">
      <a class="q-back" href={view.kind === 'question' ? base : sourcesAxis}>
        <Icon name="caret-left" />{view.kind === 'question' ? strings.allQuestions : strings.allSources}
      </a>
      {#if view.kind === 'question'}
        <div class="q-qhead__title">
          {#if q}<Chip colour={q.colour}>Q{q.colour}</Chip>{/if}
          <h2 class={['q-qhead__text', !headWhole && 'is-clamped']} {@attach cut((c) => (headCut = c))}>
            {q ? q.text : strings.unsorted}
          </h2>
        </div>
      {:else}
        <h2 class={['q-qhead__text q-qhead__text--source', !headWhole && 'is-clamped']} {@attach cut((c) => (headCut = c))}>
          {heading(view.source)}
        </h2>
      {/if}
      {#if headCut || headWhole}
        <button type="button" class="q-ncard__more" aria-expanded={headWhole} onclick={() => (headWhole = !headWhole)}>
          {headWhole ? strings.showLessText : strings.showMoreText}
        </button>
      {/if}
      <p class="q-qhead__line">
        {#if view.kind === 'source'}
          {[shortName(view.source), kindOf(view.source).label, strings.noteCount(all.length)].join(', ')}
        {:else if !q}
          {all.length ? strings.unsortedToFile(all.length) : ''}
        {:else}
          {all.length ? strings.notesFromSources(all.length, sourcesOf(all)) : ''}
        {/if}
      </p>
      {#if view.kind === 'source'}
        {@const file = fileLink(view.source)}
        <div class="q-qhead__links">
          <a class="q-btn q-btn--secondary q-btn--sm" href={sourceLink(view.source)}>{strings.openSource}</a>
          {#if file}<a class="q-btn q-btn--secondary q-btn--sm" href={file}>{strings.read}</a>{/if}
        </div>
      {/if}
    </header>
    {@render toolbar()}
    <div class="q-notes">
      {#if tier !== 'tiny' || narrowed}{@render scopeLine()}{/if}
      {#if !all.length}
        {@render empty(
          view.kind === 'source' ? strings.noNotesFromSource : q ? strings.questionEmpty : strings.everythingFiled,
        )}
      {:else if !shown.length}
        <Empty icon="magnifying-glass" text={strings.noNotesMatch} />
        <Button onclick={clearAll}>{strings.clearFilters}</Button>
      {:else}
        <Cards
          {groups}
          {ctx}
          {scope}
          {flat}
          {reorder}
          {narrowed}
          viewQuestion={questionOf}
          {startsOpen}
          onthinking={(n) => (thinking = n)}
          headLead={view.kind === 'source' ? headLead : undefined}
          headAside={view.kind === 'question' ? headAside : undefined}
        />
      {/if}
    </div>
  {:else}
    <Summary
      total={rows.length}
      noun={strings.sourceNoun}
      also={strings.withNotes}
      needs={withoutNotes ? [{ key: 'none', text: strings.noSourceNotes(withoutNotes), count: withoutNotes }] : []}
      partsLabel={strings.notesByQuestion}
      onneed={() => goto(`/p/sources/?id=${session.projectId}&need=notes`)}
    />
    {@render toolbar()}
    <div class="q-notes">
      {#if narrowed || query.trim()}
        <Scope shown={rowGroups.reduce((n, g) => n + g.rows.length, 0)} total={rows.length} noun={strings.sourceNoun} filters={tags} onremove={removeTag} onclear={clearAll} />
      {/if}
      {#if rows.length && !rowGroups.some((g) => g.rows.length)}
        <Empty icon="magnifying-glass" text={strings.noSourcesMatch} />
      {:else}
        <SourceList groups={rowGroups} href={hrefSource} {narrowed} />
      {/if}
    </div>
  {/if}
{/if}

<Sheet bind:open={() => sheet !== undefined, (open) => !open && (sheet = undefined)} title={strings.newNote}>
  {#if sheet}
    {#if !writer}<p class="q-hint" role="status">{strings.sheetReadOnly}</p>{/if}
    <form class="q-form" onsubmit={saveNote}>
      <label
        >{strings.source}
        <select bind:value={sheet.sourceId} required>
          {#each board?.sources.values() ?? [] as s (s.id)}<option value={s.id}>{heading(s)}</option>{/each}
        </select>
      </label>
      <label>{strings.quote}<textarea rows="4" bind:value={sheet.quote}></textarea></label>
      <label>{strings.quotePage}<input inputmode="numeric" bind:value={sheet.page} /></label>
      {#if sheet.quote.trim()}<SpeakerFields bind:value={sheet.speaker} />{/if}
      <label>{strings.yourThinking}<textarea class="q-form__thinking" rows="3" bind:value={sheet.thinking}></textarea></label>
      <div class="q-form__actions">
        <Button variant="ghost" onclick={() => (sheet = undefined)}>{strings.cancel}</Button>
        <Button variant="primary" type="submit" disabled={!writer || (!sheet.quote.trim() && !sheet.thinking.trim())}>
          {strings.addNote}
        </Button>
      </div>
    </form>
  {/if}
</Sheet>
<ThinkingSheet {session} bind:note={thinking} />
