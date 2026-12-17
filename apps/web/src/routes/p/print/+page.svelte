<script lang="ts">
import { arrange, listGroups, listTitle } from '@quotato/core/cite/list';
import { readingText } from '@quotato/core/cite/note';
import type { Note } from '@quotato/core/model/types';
import { bibliographyOptions, column, listQuestions, readProject, withCollections } from '@quotato/core/model/ydoc';
import { flushSync, tick } from 'svelte';
import { type Entry, list as listEntries, setItems } from '#lib/cite.ts';
import { listedOf } from '#lib/fixes.ts';
import PageBar from '#lib/PageBar.svelte';
import { reveal } from '#lib/reveal.ts';
import SafeCitationHtml from '#lib/SafeCitationHtml.svelte';
import { FOLD, fold, tierOf } from '#lib/scale.ts';
import { useSession } from '#lib/session.ts';
import { noteCite } from '#lib/sourceRow.ts';
import { sourceList } from '#lib/sources.svelte.ts';
import { strings } from '#lib/strings.ts';
import Button from '#lib/ui/Button.svelte';
import Chip from '#lib/ui/Chip.svelte';
import Empty from '#lib/ui/Empty.svelte';
import Group from '#lib/ui/Group.svelte';
import Icon from '#lib/ui/Icon.svelte';
import More from '#lib/ui/More.svelte';
import { isOpen, setOpen } from '#lib/ui/prefs.svelte.ts';
import { pagesOf } from './pages.ts';

// Print (ui-plan.md, Print): for a teacher. The project, its questions, the notes under each (Unsorted last), then the
// bibliography in the project's style and options. The sheet is what prints; the rest of the screen is for looking at
// it first: what is in it and how long it comes to, and each section folded, drawing its first rows.
const session = useSession();
const list = sourceList(() => session);
const ready = $derived(session.version >= 0 && session.mode !== 'loading');
const options = $derived(
  session.version >= 0 && ready ? bibliographyOptions(readProject(session.doc)) : { annotated: false, split: false },
);

type Printed = { note: Note; quote: string; cite: string };
type Section = { key: string; heading: string; name: string; colour?: number; notes: Printed[] };

// As Notes counts them: a deleted source's notes are left out.
const questions = $derived(ready && session.version >= 0 ? listQuestions(session.doc) : []);
const byId = $derived(new Map(list.sources.map((s) => [s.id, s])));
const groups = $derived.by((): Section[] => {
  if (!ready || session.version < 0) return [];
  const doc = session.doc;
  const live = (n: Note): Printed | undefined => {
    const s = byId.get(n.sourceId);
    return s ? { note: n, quote: n.evidence ? readingText(n.evidence.quote) : '', cite: noteCite(n, s) } : undefined;
  };
  const of = (id: string | null) => column(doc, id).flatMap((n) => live(n) ?? []);
  return [
    ...questions.map((q) => ({
      key: q.id,
      heading: `Q${q.colour}: ${q.text}`,
      name: q.text,
      colour: q.colour,
      notes: of(q.id),
    })),
    { key: 'unsorted', heading: strings.unsorted, name: strings.unsorted, notes: of(null) },
  ].filter((g) => g.notes.length);
});
// A note filed under two questions prints under both; the contents says how many do.
const again = $derived.by(() => {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const g of groups) for (const p of g.notes) (seen.has(p.note.id) ? twice : seen).add(p.note.id);
  return twice;
});

// The list as Bibliography renders it.
const listed = $derived(listedOf(list.sources));
let entries = $state<Entry[]>();
let listFailed = $state(false);
let attempt = $state(0);
$effect(() => {
  attempt;
  const st = list.style;
  const ids = listGroups(listed, options.split);
  const items = withCollections(list.sources).map((s) => s.csl);
  let stale = false;
  entries = undefined;
  listFailed = false;
  setItems(st, items)
    .then((r) => {
      if (!r.ok) throw new Error(r.error.code);
      return Promise.all(ids.map((g) => listEntries(st, g)));
    })
    .then(
      (e) => {
        if (!stale) entries = e.flat().filter((x) => x.text.trim());
      },
      () => {
        if (!stale) listFailed = true;
      },
    );
  return () => {
    stale = true;
  };
});
const sections = $derived(entries ? arrange(entries, list.sources, options) : []);
const empty = $derived(ready && !groups.length && !listed.length);
const listPending = $derived(listed.length > 0 && !entries);

const noteCount = $derived(groups.reduce((n, g) => n + g.notes.length, 0));
const entryCount = $derived(entries ? entries.length : listed.length);
const tier = $derived(tierOf(noteCount + entryCount));
const side = $derived(tier !== 'tiny');
const pages = $derived(
  pagesOf({
    notes: groups.flatMap((g) =>
      g.notes.map((p) => ({ quote: p.quote.length, thought: p.note.thinking?.text?.length ?? 0, cite: p.cite.length })),
    ),
    entries: sections.flatMap((s) =>
      s.entries.map((e) => ({ text: e.text.length, annotation: e.annotation?.length ?? 0 })),
    ),
    questions: questions.length,
    sections:
      (questions.length ? 1 : 0) + groups.length + (listed.length ? 1 : 0) + sections.filter((s) => s.heading).length,
  }),
);
const sentence = $derived(
  strings.printSentence(
    [
      questions.length && strings.printCount(questions.length, strings.printQuestionNoun),
      noteCount && strings.printCount(noteCount, strings.printNoteNoun),
      entryCount && strings.printCount(entryCount, strings.printEntryNoun),
    ].filter((p) => !!p) as string[],
  ),
);

const why = $derived(noteCount && !questions.length ? strings.printNoQuestions : noteCount ? '' : strings.printNoNotes);

// Sections fold on screen and draw their first rows; on paper every one is open and draws every row, so what prints
// is the same whatever was folded (beforeprint for the browser's own command, the media query where a test or a PDF
// export switches the media instead).
let printing = $state(false);
$effect(() => {
  const media = matchMedia('print');
  const set = (on: boolean) => {
    printing = on;
    flushSync();
  };
  const before = () => set(true);
  const after = () => set(false);
  const change = () => set(media.matches);
  addEventListener('beforeprint', before);
  addEventListener('afterprint', after);
  media.addEventListener('change', change);
  return () => {
    removeEventListener('beforeprint', before);
    removeEventListener('afterprint', after);
    media.removeEventListener('change', change);
  };
});
let opened = $state<Record<string, number>>({});
// Where a large project starts: the questions and the first section open, the rest a click away.
// A jump opens its section for now, without leaving it open for next time; only a click on a header is remembered.
let forced = $state<Record<string, boolean>>({});
const open = (key: string, at: number) => printing || (forced[key] ?? isOpen('print', key, tier !== 'large' || at < 2));
function toggle(key: string, on: boolean) {
  forced[key] = on;
  setOpen('print', [key], on);
}
const rows = (key: string, total: number) => (printing ? total : fold(total, opened[key] ?? 0).shown);
const more = (key: string) => {
  opened[key] = (opened[key] ?? 0) + 1;
};

async function jump(key: string) {
  forced[key] = true;
  await tick();
  reveal(document.getElementById(`print-${key}`), 'start');
}
async function showRepeated() {
  const g = groups.find((s) => s.notes.some((p) => again.has(p.note.id)));
  const at = g?.notes.findIndex((p) => again.has(p.note.id)) ?? -1;
  if (!g || at < 0) return;
  forced[g.key] = true;
  opened[g.key] = Math.max(opened[g.key] ?? 0, Math.ceil((at + 1) / FOLD) - 1);
  await tick();
  reveal(document.getElementById(`print-${g.key}`)?.querySelector(`[data-note="${g.notes[at]?.note.id}"]`));
}
</script>

<svelte:head><title>{strings.screenTitle(strings.print)}</title></svelte:head>

<PageBar title={strings.print}>
  <div class="actions">
    {#if listFailed}<Button onclick={() => attempt++}>{strings.tryAgain}</Button>{/if}
    <Button variant="primary" icon="printer" disabled={!ready || empty || listPending} onclick={() => window.print()}>
      {strings.printOrSave}
    </Button>
  </div>
</PageBar>

{#if empty}
  <div class="none">
    <Empty icon="printer" text={strings.printEmpty} />
    <a class="q-btn q-btn--secondary" href={`/p/sources/?id=${session.projectId}`}>{strings.addSource}</a>
  </div>
{:else}
  <div class={['q-split', 'q-split--lead', !side && 'q-split--solo', 'sheet']}>
    {#if side}
      <aside class="contents" aria-label={strings.printContents}>
        <p class="pages">{strings.printPages(pages)}</p>
        <p class="q-caption">{sentence}</p>
        {#if why}<p class="q-caption">{why}</p>{/if}
        {#if again.size}
          <button type="button" class="q-need" onclick={showRepeated}><Icon name="info" />{strings.printRepeated(again.size)}</button>
        {/if}
        <nav aria-label={strings.printContents}>
          <ul class="toc">
            {#if questions.length}
              <li><button type="button" class="toc__row" onclick={() => jump('questions')}><span class="toc__name">{strings.questions}</span><span class="toc__n">{questions.length}</span></button></li>
            {/if}
            {#each groups as g (g.key)}
              <li>
                <button type="button" class="toc__row" onclick={() => jump(g.key)}>
                  {#if g.colour}<Chip colour={g.colour}>Q{g.colour}</Chip>{/if}
                  <span class="toc__name">{g.name}</span><span class="toc__n">{g.notes.length}</span>
                </button>
              </li>
            {/each}
            {#if listed.length}
              <li><button type="button" class="toc__row" onclick={() => jump('bibliography')}><span class="toc__name">{listTitle(list.style, options.annotated)}</span><span class="toc__n">{entryCount}</span></button></li>
            {/if}
          </ul>
        </nav>
      </aside>
    {:else}
      <p class="q-caption lead">{sentence} {strings.printPages(pages)}. {why}</p>
    {/if}

    <div class="q-desk">
      <article class="q-doc q-print page">
        <h1 class="title">{session.title}</h1>

        {#if questions.length}
          <div class="part" id="print-questions">
            <Group level={2} label={strings.questions} count={questions.length} open={open('questions', 0)} ontoggle={(o) => toggle('questions', o)}>
              <ol class="questions">
                {#each questions as q (q.id)}<li>Q{q.colour}: {q.text}</li>{/each}
              </ol>
            </Group>
          </div>
        {/if}

        {#each groups as g, i (g.key)}
          {@const shown = rows(g.key, g.notes.length)}
          <div class="part" id="print-{g.key}">
            <Group level={2} label={g.heading} count={g.notes.length} open={open(g.key, i + 1)} ontoggle={(o) => toggle(g.key, o)}>
              <div class="notes">
                {#each g.notes.slice(0, shown) as p (p.note.id)}
                  <div class="note" data-note={p.note.id}>
                    {#if p.note.evidence}<blockquote class="quote">“{p.quote}”</blockquote>{/if}
                    {#if p.note.thinking?.text}<p class="thought">{p.note.thinking.text}</p>{/if}
                    <p class="cite">{p.cite}</p>
                  </div>
                {/each}
              </div>
              {#if shown < g.notes.length}<More left={g.notes.length - shown} onmore={() => more(g.key)} />{/if}
            </Group>
          </div>
        {/each}

        <!-- Here, not in the bar, so the browser's own Print command shows it too. -->
        {#if listPending}<p class="wait" role={listFailed ? 'alert' : 'status'}>{listFailed ? strings.printListFailed : strings.printListLoading}</p>{/if}
        {#if sections.length}
          <div class="part" id="print-bibliography">
            <Group level={2} label={listTitle(list.style, options.annotated)} count={entryCount} open={open('bibliography', groups.length + 1)} ontoggle={(o) => toggle('bibliography', o)}>
              {#each sections as section (section.heading ?? '')}
                {@const key = `bib-${section.heading ?? ''}`}
                {@const shown = rows(key, section.entries.length)}
                {#if section.heading}<h3 class="sub">{section.heading}</h3>{/if}
                <div class="notes">
                  {#each section.entries.slice(0, shown) as e (e.id)}
                    <div class="entry" data-entry={e.id}>
                      <p class="cite-entry"><SafeCitationHtml html={e.html} /></p>
                      {#if e.annotation}<p class="annotation">{e.annotation}</p>{/if}
                    </div>
                  {/each}
                </div>
                {#if shown < section.entries.length}<More left={section.entries.length - shown} onmore={() => more(key)} />{/if}
              {/each}
            </Group>
          </div>
        {/if}
      </article>
    </div>
  </div>
{/if}

<style>
  .actions { display: flex; gap: var(--space-2); }
  .none { display: grid; justify-items: center; gap: var(--space-4); padding-top: var(--space-8); }
  .sheet { row-gap: var(--space-4); }
  .lead { margin: 0; grid-column: 1 / -1; }
  /* The contents stays beside the sheet while it scrolls, and scrolls itself when it is longer than the window. */
  .contents { position: sticky; top: calc(var(--stick) + var(--space-4)); display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); max-height: calc(100dvh - var(--stick) - var(--space-8)); overflow-y: auto; }
  @media (max-width: 1000px) { .contents { position: static; max-height: none; } }
  .pages { margin: 0; font: var(--text-large-title); letter-spacing: var(--tracking-large-title); color: var(--ink-1); }
  .contents :global(.q-caption) { margin: 0; }
  .contents .q-need { justify-self: start; text-align: start; }
  .toc { list-style: none; margin: var(--space-2) 0 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); }
  .toc__row { all: unset; box-sizing: border-box; width: 100%; display: flex; align-items: center; gap: var(--space-2); min-height: var(--row-h); padding: 0 var(--space-2); margin: 0 calc(-1 * var(--space-2)); border-radius: var(--radius-sm); font: var(--text-small); color: var(--ink-1); cursor: pointer; }
  .toc__row:hover { background: var(--row-hover); }
  .toc__row:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
  .toc__name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .toc__n { font: var(--text-locator); color: var(--ink-3); }
  .page { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-6); }
  /* a long URL or DOI wraps instead of running off the paper (not in a group's header, where it would split its count) */
  :is(.title, .sub, .questions, .note, .entry, .wait) { overflow-wrap: anywhere; }
  .part { scroll-margin-top: var(--stick); }
  .title { margin: 0; font: var(--text-large-title); letter-spacing: var(--tracking-large-title); }
  .sub { margin: var(--space-4) 0 var(--space-2); font: var(--text-heading); }
  .wait { margin: 0; color: var(--ink-2); }
  /* Q1, Q2… already number them */
  .questions { margin: 0; padding: 0; list-style: none; display: grid; gap: var(--space-1); }
  .notes { display: grid; gap: var(--space-4); }
  .note { display: grid; gap: var(--space-2); padding: var(--space-2); margin: calc(-1 * var(--space-2)); border-radius: var(--radius-xs); break-inside: avoid; transition: background-color var(--dur-hover) var(--ease-out); }
  .note:global([data-hit]) { background: var(--finding-bg); transition-duration: var(--dur-press); }
  .quote { margin: 0; font: var(--text-quote); }
  .thought { margin: 0; font: var(--text-note); }
  .cite { margin: 0; font: var(--text-small); color: var(--ink-2); }
  .entry { display: grid; gap: var(--space-1); break-inside: avoid; }
  .cite-entry { margin: 0; padding-left: var(--space-8); text-indent: calc(-1 * var(--space-8)); }
  .annotation { margin: 0; padding-left: var(--space-8); }
  @media (prefers-reduced-motion: reduce) { .note { transition: none; } }
  @media print {
    :global(.q-topbar) { display: none; }
    .contents, .lead { display: none; }
    .page { max-width: none; }
    /* the hover room around a note is for the screen; on paper it would push the right edge past the page */
    .note { margin: 0; padding: 0; }
  }
</style>