<script lang="ts">
import { kindOf } from '#lib/sourceRow.ts';
import { strings } from '#lib/strings.ts';
import Chip from '#lib/ui/Chip.svelte';
import Group from '#lib/ui/Group.svelte';
import Icon from '#lib/ui/Icon.svelte';
import { isOpen, setOpen } from '#lib/ui/prefs.svelte.ts';
import type { SourceRow } from './board.ts';

// The sources that have notes, one light row each: its name and kind, the questions its notes are under, and how
// many notes. A row opens that source's notes. The rows are light, so all of them are drawn.
let {
  groups,
  href,
  narrowed,
}: {
  groups: { key: string; label: string; rows: SourceRow[] }[];
  href: (id: string) => string;
  narrowed: boolean;
} = $props();
</script>

{#snippet rows(g: { key: string; rows: SourceRow[] })}
  <ul class="q-nsrcs">
    {#each g.rows as r (r.source.id)}
      <li>
        <a class="q-nsrc" href={href(r.source.id)} data-source-row>
          <span class="q-kind"><Icon name={kindOf(r.source).icon} /></span>
          <span class="q-nsrc__main">
            <span class="q-nsrc__title">{r.title}</span>
            <span class="q-nsrc__caption">{r.caption}</span>
          </span>
          <span class="q-nsrc__qs">
            {#each r.questions.slice(0, 3) as q (q.id)}<Chip colour={q.colour}>Q{q.colour}</Chip>{/each}
            {#if r.questions.length > 3}<span class="q-nsrc__more" title={r.questions.slice(3).map((q) => `Q${q.colour}`).join(', ')}>{strings.moreQuestions(r.questions.length - 3)}</span>{/if}
          </span>
          <span class="q-nsrc__n">{strings.noteCount(r.notes)}</span>
        </a>
      </li>
    {/each}
  </ul>
{/snippet}

{#each groups as g, i (g.key)}
  {#if g.label === ''}
    {@render rows(g)}
  {:else}
    <Group
      label={g.label}
      count={g.rows.length}
      open={isOpen('notes', `sources:${g.key}`, i < 3 || narrowed)}
      ontoggle={(open) => setOpen('notes', [`sources:${g.key}`], open)}
    >
      {@render rows(g)}
    </Group>
  {/if}
{/each}
