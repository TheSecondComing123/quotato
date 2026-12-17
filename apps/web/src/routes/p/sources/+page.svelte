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
import { createNote, listNotes, listQuestions, readSource } from '@quotato/core/model/ydoc';
import { detect } from '@quotato/core/sources/detect';
import { type PastedEntry, splitBibliography } from '@quotato/core/sources/paste';
import { tick, untrack } from 'svelte';
import { handoff } from '#lib/handoff.svelte.ts';
import PageBar from '#lib/PageBar.svelte';
import { paste } from '#lib/quickcite.svelte.ts';
import SourceForm from '#lib/SourceForm.svelte';
import SourcePanel from '#lib/SourcePanel.svelte';
import SourceRow from '#lib/SourceRow.svelte';
import SpeakerFields from '#lib/SpeakerFields.svelte';
import { fold, tierOf } from '#lib/scale.ts';
import { useSession } from '#lib/session.ts';
import { heading, type Info, infoOf, kindOf, meta, NEEDS, type Need, words } from '#lib/sourceRow.ts';
import { sourceList } from '#lib/sources.svelte.ts';
import { strings } from '#lib/strings.ts';
import Button from '#lib/ui/Button.svelte';
import Empty from '#lib/ui/Empty.svelte';
import Facets, { type Facet } from '#lib/ui/Facets.svelte';
import Field from '#lib/ui/Field.svelte';
import Group from '#lib/ui/Group.svelte';
import Icon from '#lib/ui/Icon.svelte';
import More from '#lib/ui/More.svelte';
import { isOpen, setOpen } from '#lib/ui/prefs.svelte.ts';
import Scope from '#lib/ui/Scope.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import Summary from '#lib/ui/Summary.svelte';
import ViewMenu from '#lib/ui/ViewMenu.svelte';
import { page } from '$app/state';

// Sources (ui-plan.md, Sources): the list, its filters, the side panel, and the sheets that add and edit.
const session = useSession();
const list = sourceList(() => session);
const writer = $derived(session.mode === 'writer');

let selected: ID | undefined = $state();
let note = $state(''); // a line for the panel, like "You already have this one."
let search = $state('');
// Facet choices by facet: a source passes a facet when it has any of the values picked in it.
let filters: Record<string, string[]> = $state({});
let groupBy: 'status' | 'kind' | 'role' | 'none' = $state('status');
let sortBy: 'author' | 'title' | 'year' | 'added' = $state('author');
// How many more batches of rows each group has drawn, by group and by what is being shown.
let drawn: Record<string, number> = $state({});
let pane: HTMLElement | undefined = $state();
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

// A link from Home or Notes lands here with a filter or a source in the address.
const asked = page.url.searchParams;
const need = asked.get('need');
if (NEEDS.includes(need as Need)) filters = { status: [need as string] };
let landing = asked.get('source');
let landingQuestion = asked.get('q');

const notes: Note[] = $derived(session.version >= 0 ? listNotes(session.doc) : []);
const questions = $derived(session.version >= 0 ? listQuestions(session.doc) : []);

// Each source with its need and the questions its notes sit under, worked out once per change.
const infos: Info[] = $derived.by(() => {
  const broken = new Set(list.findings.map((f) => f.targetId));
  // A live question is one with a colour; a note's filing under a deleted one counts for nothing.
  const colour = new Map(questions.map((q) => [q.id, q.colour]));
  const by = new Map<ID, { n: number; questions: Set<ID>; fix: boolean }>();
  for (const n of notes) {
    const e = by.get(n.sourceId) ?? { n: 0, questions: new Set<ID>(), fix: false };
    e.n++;
    e.fix ||= broken.has(n.id);
    for (const id of Object.keys(n.questions)) if (colour.has(id)) e.questions.add(id);
    by.set(n.sourceId, e);
  }
  return list.sources.map((s) => {
    const e = by.get(s.id);
    const filed = [...(e?.questions ?? [])].map((id) => ({ id, colour: colour.get(id) ?? 0 }));
    return infoOf(
      s,
      e?.n ?? 0,
      filed.sort((a, b) => a.colour - b.colour),
      broken.has(s.id) || !!e?.fix,
    );
  });
});
const tier = $derived(tierOf(infos.length));
const current = $derived(selected ? list.sources.find((s) => s.id === selected) : undefined);
const currentNotes = $derived(current ? notes.filter((n) => n.sourceId === current.id) : []);

// What a source is, in each facet.
const FACETS = ['status', 'kind', 'role', 'question', 'file'] as const;
const valuesOf = (i: Info, facet: string): string[] =>
  facet === 'status'
    ? [i.need]
    : facet === 'kind'
      ? [i.s.csl.type]
      : facet === 'role'
        ? [i.s.role ?? 'none']
        : facet === 'question'
          ? i.questions.length
            ? i.questions.map((q) => q.id)
            : ['none']
          : [i.file ? 'yes' : 'no'];
const passes = (i: Info, except?: string) =>
  FACETS.every((f) => f === except || !filters[f]?.length || valuesOf(i, f).some((v) => filters[f]?.includes(v)));
const terms = $derived(words(search));
const found = $derived(terms.length ? infos.filter((i) => terms.every((t) => i.text.includes(t))) : infos);
const rows = $derived(found.filter((i) => passes(i)));
const narrowed = $derived(terms.length > 0 || Object.values(filters).some((v) => v.length));

const count = (need: Need) => infos.filter((i) => i.need === need).length;
// The kinds in this project, the biggest first, in every list that names them.
const kinds = $derived.by(() => {
  const n = new Map<string, { label: string; count: number }>();
  for (const i of infos) {
    const k = n.get(i.s.csl.type) ?? { label: kindOf(i.s).label, count: 0 };
    k.count++;
    n.set(i.s.csl.type, k);
  }
  return [...n].map(([key, v]) => ({ key, ...v })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
});

// Each facet counts what the other filters and the search leave, so a value that would show nothing reads 0.
const facets = $derived.by((): Facet[] => {
  const options = (facet: string, all: { value: string; label: string; colour?: number }[]) => {
    const pool = found.filter((i) => passes(i, facet));
    return all.map((o) => ({ ...o, count: pool.filter((i) => valuesOf(i, facet).includes(o.value)).length }));
  };
  const some = (f: (i: Info) => boolean) => infos.some(f);
  return [
    {
      key: 'status',
      label: strings.facetStatus,
      options: options(
        'status',
        NEEDS.map((value) => ({ value, label: strings.sourceStatus[value] })),
      ),
    },
    {
      key: 'kind',
      label: strings.facetKind,
      options: options(
        'kind',
        kinds.map((k) => ({ value: k.key, label: k.label })),
      ),
    },
    {
      key: 'role',
      label: strings.facetRole,
      options: options('role', [
        { value: 'primary', label: strings.roles.primary },
        { value: 'secondary', label: strings.roles.secondary },
        ...(some((i) => !i.s.role) ? [{ value: 'none', label: strings.roleNone }] : []),
      ]),
    },
    ...(questions.length
      ? [
          {
            key: 'question',
            label: strings.facetQuestion,
            options: options('question', [
              ...questions.map((q) => ({ value: q.id, label: q.text, colour: q.colour })),
              ...(some((i) => !i.questions.length) ? [{ value: 'none', label: strings.noQuestionYet }] : []),
            ]),
          },
        ]
      : []),
    {
      key: 'file',
      label: strings.facetFile,
      options: options('file', [
        { value: 'yes', label: strings.hasFile },
        { value: 'no', label: strings.hasNoFile },
      ]),
    },
  ];
});
// The applied filters, for the line under the toolbar.
const applied = $derived([
  ...(terms.length ? [{ key: 'search', label: strings.searchedFor(search.trim()) }] : []),
  ...facets.flatMap((f) =>
    f.options
      .filter((o) => filters[f.key]?.includes(o.value))
      .map((o) => ({ key: `${f.key}:${o.value}`, label: o.label, colour: o.colour })),
  ),
]);
function unfilter(key: string) {
  if (key === 'search') {
    search = '';
    return;
  }
  const [facet = '', ...value] = key.split(':');
  filters = { ...filters, [facet]: (filters[facet] ?? []).filter((v) => v !== value.join(':')) };
}
const clear = () => {
  search = '';
  filters = {};
};

const collate = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
const BY = {
  author: (a: Info, b: Info) => collate(a.sortWho, b.sortWho) || collate(a.title, b.title),
  title: (a: Info, b: Info) => collate(a.title, b.title),
  year: (a: Info, b: Info) => (a.year ?? 9999) - (b.year ?? 9999) || collate(a.sortWho, b.sortWho),
  added: (a: Info, b: Info) => (a.s.createdAt < b.s.createdAt ? 1 : a.s.createdAt > b.s.createdAt ? -1 : 0),
};
// A handful of sources is one flat list in the order they were added, whatever the View says: a new one lands at
// the end, and a lookup that finishes does not move it.
const by = $derived(tier === 'tiny' ? 'none' : groupBy);
type Part = { key: string; label: string; rows: Info[] };
const groups = $derived.by((): Part[] => {
  const sorted = tier === 'tiny' ? rows : [...rows].sort(BY[sortBy]);
  if (!sorted.length) return [];
  if (by === 'none') return [{ key: 'all', label: strings.allSources, rows: sorted }];
  const keyOf = (i: Info) => (by === 'status' ? i.need : by === 'kind' ? i.s.csl.type : (i.s.role ?? 'none'));
  const into = new Map<string, Info[]>();
  for (const i of sorted) into.set(keyOf(i), [...(into.get(keyOf(i)) ?? []), i]);
  const order: { key: string; label: string }[] =
    by === 'status'
      ? NEEDS.map((key) => ({ key, label: strings.sourceStatus[key] }))
      : by === 'kind'
        ? kinds
        : [
            { key: 'primary', label: strings.roles.primary },
            { key: 'secondary', label: strings.roles.secondary },
            { key: 'none', label: strings.roleNone },
          ];
  return order.flatMap((o) => (into.has(o.key) ? [{ ...o, rows: into.get(o.key) ?? [] }] : []));
});
// A group of finished work starts folded in a big project, unless the student is looking for something.
const foldId = (g: Part) => `${by}:${g.key}`;
const shut = (g: Part) => by === 'status' && g.key === 'ready' && tier === 'large' && !narrowed && groups.length > 1;
const batch = (g: Part) => `${JSON.stringify([search, filters, by, sortBy])}${g.key}`;

const needs = $derived(
  (['fix', 'file', 'notes'] as const).map((key) => ({
    key,
    text: strings.sourceNeed[key](count(key)),
    count: count(key),
    ...(key === 'fix' && { icon: 'warning' as const }),
  })),
);

const readOf = (s: Source) => {
  const file = Object.values(s.blobs)[0];
  return file && `/p/read/?id=${session.projectId}&source=${s.id}&file=${file.sha256}`;
};

function select(id: ID, line = '') {
  selected = id;
  note = line;
  // Stacked under the list in a narrow window, the pane would open out of sight.
  if (matchMedia('(max-width: 1000px)').matches) tick().then(() => pane?.scrollIntoView({ block: 'nearest' }));
}
function close() {
  const id = selected;
  selected = undefined;
  note = '';
  tick().then(() => document.querySelector<HTMLElement>(`li[data-source="${id}"] .q-source__select`)?.focus());
}
$effect(() => {
  void current?.id;
  pane?.scrollTo(0, 0);
});
function onkeydown(e: KeyboardEvent) {
  const inside = e.target instanceof Element && e.target.closest('dialog, [popover], [role="menu"]');
  if (e.key === 'Escape' && selected && !sheet && !inside && !e.defaultPrevented) close();
}

// Opens a source's group, draws its row and brings it into view.
function show(id: ID) {
  if (tier !== 'tiny') {
    const g = groups.find((p) => p.rows.some((i) => i.s.id === id));
    if (!g) return;
    const at = g.rows.findIndex((i) => i.s.id === id);
    setOpen('sources', [foldId(g)], true);
    while (fold(g.rows.length, drawn[batch(g)] ?? 0).shown <= at) drawn[batch(g)] = (drawn[batch(g)] ?? 0) + 1;
  }
  tick().then(() => document.querySelector(`li[data-source="${id}"]`)?.scrollIntoView({ block: 'nearest' }));
}
$effect(() => {
  const id = landing;
  if (id && infos.some((i) => i.s.id === id)) {
    landing = null;
    untrack(() => {
      select(id);
      show(id);
    });
  }
});
$effect(() => {
  const id = landingQuestion;
  if (id && questions.some((q) => q.id === id)) {
    landingQuestion = null;
    filters = { ...filters, question: [id] };
  }
});

// A source the student just added or pasted opens; the filters clear only if they would hide its row.
async function reveal(id: ID, line = '') {
  if (!rows.some((i) => i.s.id === id)) clear();
  select(id, line);
  await tick();
  show(id);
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

<svelte:window {onkeydown} />

<PageBar title={strings.sources}>
  <Button variant="primary" icon="plus" disabled={!writer} onclick={() => (sheet = { kind: 'add' })}>{strings.addSource}</Button>
</PageBar>

{#if list.sources.length === 0}
  <div class="empty">
    <Empty icon="books" text={strings.sourcesEmpty} />
    {#if sheet?.kind !== 'add'}{@render pasteForm()}{/if}
  </div>
{:else if list.checkedOnce}
  <!-- Held until the first check is back: a source that needs a fix joins the first group, and the list would jump. -->
  <div class="top">
    <Summary
      total={infos.length}
      noun={strings.sourcesNoun}
      partsLabel={strings.sourcesByKind}
      {needs}
      parts={kinds.map((k) => ({ key: k.key, label: k.label, count: k.count }))}
      onneed={(key) => {
        search = '';
        filters = { status: [key] };
      }}
      onpart={(key) => {
        search = '';
        filters = { kind: [key] };
      }}
    />
    {#if !needs.some((n) => n.count)}<p class="good">{strings.sourcesAllGood}</p>{/if}
    {#if importLine && !sheet}<p class="q-imported" role="status">{importLine}</p>{/if}
  </div>

  {#if tier !== 'tiny'}
    <div class="q-toolbar">
      <Field class="q-toolbar__search" hideLabel icon="magnifying-glass" label={strings.searchSources} placeholder={strings.searchSources} type="search" bind:value={search} />
      <Facets {facets} bind:selected={filters} />
      <div class="q-toolbar__end">
        <ViewMenu
          group={{
            options: [
              { value: 'status', label: strings.facetStatus },
              { value: 'kind', label: strings.facetKind },
              { value: 'role', label: strings.facetRole },
              { value: 'none', label: strings.groupNone },
            ],
            value: groupBy,
            onpick: (v) => (groupBy = v),
          }}
          sort={{
            options: [
              { value: 'author', label: strings.sortAuthor },
              { value: 'title', label: strings.sortTitle },
              { value: 'year', label: strings.sortYear },
              { value: 'added', label: strings.sortAdded },
            ],
            value: sortBy,
            onpick: (v) => (sortBy = v),
          }}
          onfold={(open) => setOpen('sources', groups.map(foldId), open)}
        />
      </div>
    </div>
  {/if}

  <div class="body">
    <Scope shown={rows.length} total={infos.length} noun={strings.sourcesNoun} filters={applied} onremove={unfilter} onclear={clear} />
    <div class={['q-split', !current && 'q-split--solo']}>
      <div class="list">
        {#each groups as g (g.key)}
          {@const f = fold(g.rows.length, drawn[batch(g)] ?? 0)}
          {#snippet items()}
            <ul class="q-source-list" data-status={by === 'status' ? 'off' : undefined} data-chips={questions.length ? undefined : 'off'}>
              {#each g.rows.slice(0, f.shown) as i (i.s.id)}
                <SourceRow info={i} {by} current={current?.id === i.s.id} read={readOf(i.s)} onselect={() => select(i.s.id)} />
              {/each}
            </ul>
            {#if f.left}<More left={f.left} onmore={() => (drawn[batch(g)] = (drawn[batch(g)] ?? 0) + 1)} />{/if}
          {/snippet}
          {#if tier === 'tiny'}
            {@render items()}
          {:else}
            <Group label={g.label} count={g.rows.length} open={isOpen('sources', foldId(g), !shut(g))} ontoggle={(open) => setOpen('sources', [foldId(g)], open)}>
              {@render items()}
            </Group>
          {/if}
        {:else}
          <div class="none">
            <Empty icon="magnifying-glass" text={strings.noneMatch} />
            <Button variant="secondary" onclick={clear}>{strings.clearFilters}</Button>
          </div>
        {/each}
      </div>
      {#if current}
        <div class="q-source-pane q-enter" bind:this={pane}>
          <!-- One panel per source, so its page field doesn't carry over to the next. -->
          {#key current.id}
            <SourcePanel
              {session}
              {list}
              source={current}
              notes={currentNotes}
              note={current.id === selected ? note : ''}
              onedit={() => (sheet = { kind: 'form', id: current.id, form: sourceToForm(current) })}
              onquote={() => addQuote(current.id)}
              onclose={close}
            />
          {/key}
        </div>
      {/if}
    </div>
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
      {#if sheet.entries.length > 5}
        {@const every = sheet.entries.every((e) => e.take)}
        <Button size="sm" variant="ghost" flush onclick={() => sheet?.kind === 'review' && sheet.entries.forEach((e) => (e.take = !every))}>
          {every ? strings.untickAll : strings.tickAll}
        </Button>
      {/if}
      <ul class="q-review review">
        {#each sheet.entries as e, i (i)}
          {@const read = { csl: { ...e.csl, id: '' } } as Source}
          <li>
            <label class="q-check">
              <input type="checkbox" bind:checked={e.take} />
              <span>{e.text}</span>
            </label>
            <span class="q-caption">{strings.weReadLine(heading(read), meta(read))}</span>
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
  .why { margin: 0; color: var(--ink-2); }
  /* The checkbox in its own column; the pasted entry and what we read from it share the one beside it. */
  .review li { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--space-1) var(--space-2); align-items: baseline; }
  .review label { display: contents; }
  .review .q-caption { grid-column: 2; }
  .top { display: grid; gap: var(--space-3); }
  .good { margin: 0; font: var(--text-small); color: var(--ink-2); }
  .body { display: grid; gap: var(--space-2); }
  .none { display: grid; gap: var(--space-3); justify-items: start; }
</style>
