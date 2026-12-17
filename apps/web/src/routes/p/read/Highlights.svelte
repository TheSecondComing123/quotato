<script module lang="ts">
import type { Note } from '@quotato/core/model/types';

export type Entry = { note: Note; page: number };
export type Part = { key: string; colour: number | undefined; label: string; entries: Entry[] };
</script>

<script lang="ts">
import type { ID } from '@quotato/core/model/types';
import { fold, tierOf } from '#lib/scale.ts';
import { strings } from '#lib/strings.ts';
import Chip from '#lib/ui/Chip.svelte';
import Group from '#lib/ui/Group.svelte';
import More from '#lib/ui/More.svelte';
import { isOpen, setOpen } from '#lib/ui/prefs.svelte.ts';

// "All in this file": what the student took from it, by question, each one a way to its page. Groups fold, so a file
// with a hundred highlights opens as a short list of questions, and a long group draws its first rows.

let {
  parts,
  active,
  printed,
  onshow,
}: { parts: Part[]; active: ID | undefined; printed: (page: number) => string; onshow: (e: Entry) => void } = $props();

const total = $derived(parts.reduce((n, p) => n + p.entries.length, 0));
// A short list opens as it is; a long one opens as an overview of its questions.
const open = $derived(tierOf(total) !== 'large');
let more: Record<string, number> = $state({});
</script>

{#each parts as part (part.key)}
  {@const { shown, left } = fold(part.entries.length, more[part.key] ?? 0)}
  <Group
    label={part.label}
    count={part.entries.length}
    open={isOpen('read', part.key, open)}
    ontoggle={(o) => setOpen('read', [part.key], o)}
  >
    {#snippet lead()}{#if part.colour}<Chip colour={part.colour}>{`Q${part.colour}`}</Chip>{/if}{/snippet}
    <ul class="hl-list">
      {#each part.entries.slice(0, shown) as e (e.note.id)}
        <li>
          <button type="button" class="hl-row" data-note={e.note.id} aria-current={active === e.note.id} onclick={() => onshow(e)}>
            <span class="hl-quote">“{e.note.evidence?.quote}”</span>
            <span class="hl-page">{strings.pageLabel(printed(e.page))}</span>
          </button>
        </li>
      {/each}
    </ul>
    {#if left > 0}<More {left} onmore={() => (more[part.key] = (more[part.key] ?? 0) + 1)} />{/if}
  </Group>
{/each}

<style>
  .hl-list { list-style: none; margin: 0 calc(-1 * var(--space-2)); padding: 0; }
  .hl-row { all: unset; box-sizing: border-box; width: 100%; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--space-3); align-items: baseline; padding: var(--space-2); border-radius: var(--radius-sm); cursor: pointer; }
  .hl-row:hover { background: var(--row-hover); }
  .hl-row[aria-current='true'] { background: var(--control); }
  .hl-row:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
  .hl-quote { font: var(--text-quote-compact); color: var(--ink-1); overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow-wrap: anywhere; }
  .hl-page { font: var(--text-caption); color: var(--ink-2); white-space: nowrap; }
</style>
