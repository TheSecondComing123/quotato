<script lang="ts">
import { filedUnder, listNotes, listSources, readQuestion } from '@quotato/core/model/ydoc';
import { useSession } from '#lib/session.ts';
import { strings } from '#lib/strings.ts';
import Chip from '#lib/ui/Chip.svelte';
import { page } from '$app/state';

// A plain list until the board is built (ui-plan.md, Build order 7). ?q= is a question id or "unsorted".
const session = useSession();
const q = $derived(page.url.searchParams.get('q'));
const question = $derived(q && q !== 'unsorted' && session.version >= 0 ? readQuestion(session.doc, q) : undefined);

const notes = $derived.by(() => {
  if (session.version < 0) return [];
  const doc = session.doc;
  const titles = new Map(listSources(doc).map((s) => [s.id, String(s.csl.title ?? strings.untitledSource)]));
  return listNotes(doc)
    .filter((n) => titles.has(n.sourceId))
    .map((n) => ({ ...n, source: titles.get(n.sourceId), filed: filedUnder(doc, n) }));
});
const shown = $derived(
  q === null ? notes : notes.filter((n) => (q === 'unsorted' ? n.filed.length === 0 : n.filed.includes(q))),
);
</script>

<h1 class="title">{q === 'unsorted' ? strings.unsorted : (question?.text ?? strings.notes)}</h1>

{#if shown.length === 0}
  <p class="empty">{notes.length === 0 ? strings.notesEmpty : strings.notesEmptyHere}</p>
{:else}
  <ul class="notes">
    {#each shown as n (n.id)}
      <li class="q-card q-note" data-note={n.id}>
        {#if n.evidence}<blockquote class="q-note__quote q-note__quote--compact">{n.evidence.quote}</blockquote>{/if}
        {#if n.thinking?.text}<p class="q-note__thought">{n.thinking.text}</p>{/if}
        <div class="q-note__source">
          <b>{n.source}</b>
          {#if n.evidence?.locator}<span>{strings.page} {n.evidence.locator.value}</span>{/if}
        </div>
        <div class="q-note__meta">
          {#each n.filed as id (id)}
            {@const filed = readQuestion(session.doc, id)}
            <Chip colour={filed?.colour}>Q{filed?.colour}</Chip>
          {:else}
            <Chip>{strings.unsorted}</Chip>
          {/each}
        </div>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .title { margin: 0; font: var(--text-large-title); letter-spacing: var(--tracking-large-title); }
  .empty { margin: 0; color: var(--ink-2); max-width: var(--measure); }
  .notes { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-3); max-width: 720px; }
</style>
