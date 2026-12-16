<script lang="ts">
import { arrange, listGroups, listTitle } from '@quotato/core/cite/list';
import { readingText } from '@quotato/core/cite/note';
import type { Note } from '@quotato/core/model/types';
import { bibliographyOptions, column, listQuestions, readProject, withCollections } from '@quotato/core/model/ydoc';
import { type Entry, list as listEntries, setItems } from '#lib/cite.ts';
import { listedOf } from '#lib/fixes.ts';
import SafeCitationHtml from '#lib/SafeCitationHtml.svelte';
import { useSession } from '#lib/session.ts';
import { noteCite } from '#lib/sourceRow.ts';
import { sourceList } from '#lib/sources.svelte.ts';
import { strings } from '#lib/strings.ts';
import Button from '#lib/ui/Button.svelte';

// Print (ui-plan.md, Print): for a teacher. The project, its questions, the notes under each (Unsorted last), then the
// bibliography in the project's style and options. The page itself is what prints; the bar above it doesn't.
const session = useSession();
const list = sourceList(() => session);
const ready = $derived(session.version >= 0 && session.mode !== 'loading');
const options = $derived(
  session.version >= 0 && ready ? bibliographyOptions(readProject(session.doc)) : { annotated: false, split: false },
);

// As Notes counts them: a deleted source's notes are left out.
const groups = $derived.by(() => {
  if (!ready || session.version < 0) return [];
  const doc = session.doc;
  const live = (n: Note) => list.sources.some((s) => s.id === n.sourceId);
  return [
    ...listQuestions(doc).map((q) => ({ key: q.id, heading: `Q${q.colour}: ${q.text}`, notes: column(doc, q.id) })),
    { key: 'unsorted', heading: strings.unsorted, notes: column(doc, null) },
  ]
    .map((g) => ({ ...g, notes: g.notes.filter(live) }))
    .filter((g) => g.notes.length);
});
const questions = $derived(ready && session.version >= 0 ? listQuestions(session.doc) : []);
const byId = $derived(new Map(list.sources.map((s) => [s.id, s])));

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
</script>

<svelte:head><title>{strings.screenTitle(strings.print)}</title></svelte:head>

<div class="bar">
  <a class="q-btn q-btn--ghost q-btn--flush" href={`/p/?id=${session.projectId}`}>{strings.backToProject}</a>
  <div class="actions">
    {#if listFailed}<Button onclick={() => attempt++}>{strings.tryAgain}</Button>{/if}
    <Button variant="primary" icon="printer" disabled={!ready || empty || listPending} onclick={() => window.print()}>
      {strings.printOrSave}
    </Button>
  </div>
</div>

<article class="page">
  <h1 class="title">{session.title}</h1>
  {#if empty}<p class="empty">{strings.printEmpty}</p>{/if}

  {#if questions.length}
    <section>
      <h2 class="heading">{strings.questions}</h2>
      <ol class="questions">
        {#each questions as q (q.id)}<li>Q{q.colour}: {q.text}</li>{/each}
      </ol>
    </section>
  {/if}

  {#each groups as g (g.key)}
    <section>
      <h2 class="heading">{g.heading}</h2>
      {#each g.notes as n (n.id)}
        <div class="note" data-note={n.id}>
          {#if n.evidence}<blockquote class="quote">“{readingText(n.evidence.quote)}”</blockquote>{/if}
          {#if n.thinking?.text}<p class="thought">{n.thinking.text}</p>{/if}
          <p class="cite">{noteCite(n, byId.get(n.sourceId))}</p>
        </div>
      {/each}
    </section>
  {/each}

  <!-- Here, not in the bar, so the browser's own Print command shows it too. -->
  {#if listPending}<p class="empty" role={listFailed ? 'alert' : 'status'}>{listFailed ? strings.printListFailed : strings.printListLoading}</p>{/if}
  {#if sections.length}
    <section>
      <h2 class="heading">{listTitle(list.style, options.annotated)}</h2>
      {#each sections as section (section.heading ?? '')}
        {#if section.heading}<h3 class="sub">{section.heading}</h3>{/if}
        {#each section.entries as e (e.id)}
          <div class="entry" data-entry={e.id}>
            <p class="cite-entry"><SafeCitationHtml html={e.html} /></p>
            {#if e.annotation}<p class="annotation">{e.annotation}</p>{/if}
          </div>
        {/each}
      {/each}
    </section>
  {/if}
</article>

<style>
  /* auto margins would shrink a grid item to its content */
  .bar, .page { width: 100%; max-width: var(--measure); margin: 0 auto; }
  .bar { display: flex; justify-content: space-between; align-items: center; padding-top: var(--space-4); }
  /* a long URL or DOI wraps instead of running off the paper */
  .page { display: grid; gap: var(--space-8); overflow-wrap: anywhere; }
  .page section { display: grid; gap: var(--space-4); }
  .title { margin: 0; font: var(--text-large-title); letter-spacing: var(--tracking-large-title); }
  .heading { margin: 0; font: var(--text-title); }
  .sub { margin: 0; font: var(--text-heading); }
  .empty { margin: 0; color: var(--ink-2); }
  /* Q1, Q2… already number them */
  .questions { margin: 0; padding: 0; list-style: none; display: grid; gap: var(--space-1); }
  .note { display: grid; gap: var(--space-2); break-inside: avoid; }
  .quote { margin: 0; font: var(--text-quote); }
  .thought { margin: 0; font: var(--text-note); }
  .cite { margin: 0; font: var(--text-small); color: var(--ink-2); }
  .entry { display: grid; gap: var(--space-1); break-inside: avoid; }
  .cite-entry { margin: 0; padding-left: var(--space-8); text-indent: calc(-1 * var(--space-8)); }
  .annotation { margin: 0; padding-left: var(--space-8); }
  .actions { display: flex; gap: var(--space-2); }
  @media print { .bar { display: none; } .page { max-width: none; } }
</style>
