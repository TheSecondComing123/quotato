<script lang="ts">
import type { ID, Note } from '@quotato/core/model/types';
import type { Snippet } from 'svelte';
import { fold } from '#lib/scale.ts';
import Group from '#lib/ui/Group.svelte';
import More from '#lib/ui/More.svelte';
import { isOpen, setOpen } from '#lib/ui/prefs.svelte.ts';
import type { NoteGroup } from './board.ts';
import Card from './Card.svelte';
import type { Notes } from './ctx.svelte.ts';

// Groups of cards: each with a counted header that folds, its first cards, and "Show more" for the rest. A folded
// group draws nothing, so a question of hundreds of notes is as light as the few you are looking at.
let {
  groups,
  ctx,
  scope,
  flat = false,
  viewQuestion,
  reorder,
  narrowed,
  startsOpen = () => true,
  headLead,
  headAside,
  onthinking,
}: {
  groups: NoteGroup[];
  ctx: Notes;
  /** Keeps this view's folds apart from another's: "q:<id>". */
  scope: string;
  /** One run of cards with no header. */
  flat?: boolean;
  /** The question being viewed (null is Unsorted) when a group's cards are all under it; else each group says. */
  viewQuestion?: ID | null | undefined;
  /** Cards can be moved up and down: they are in the student's own order. */
  reorder: boolean;
  /** The search or a filter is on: a group that would start folded is open, so its matches show. */
  narrowed: boolean;
  startsOpen?: (i: number) => boolean;
  headLead?: Snippet<[NoteGroup]> | undefined;
  headAside?: Snippet<[NoteGroup]> | undefined;
  onthinking: (n: Note) => void;
} = $props();

const id = (g: NoteGroup) => `${scope}:${g.key}`;
const fromOf = (g: NoteGroup) => (g.question !== undefined ? (g.question?.id ?? null) : (viewQuestion ?? null));
const more = (gid: string) => (ctx.opened[gid] = (ctx.opened[gid] ?? 0) + 1);
</script>

{#snippet cards(g: NoteGroup)}
  {@const gid = id(g)}
  {@const f = fold(g.notes.length, ctx.opened[gid] ?? 0)}
  <div class="q-cards">
    {#each g.notes.slice(0, f.shown) as n, i (n.id)}
      <Card
        {n}
        {ctx}
        from={fromOf(g)}
        neighbours={reorder ? { list: g.notes, at: i } : undefined}
        {onthinking}
        onreveal={i === f.shown - 1 && f.left ? () => more(gid) : undefined}
      />
    {/each}
  </div>
  {#if f.left}<More left={f.left} onmore={() => more(gid)} />{/if}
{/snippet}

{#each groups as g, i (g.key)}
  {#if flat}
    {@render cards(g)}
  {:else}
    <Group
      label={g.label}
      count={g.notes.length}
      open={isOpen('notes', id(g), startsOpen(i) || narrowed)}
      ontoggle={(open) => setOpen('notes', [id(g)], open)}
    >
      {#snippet lead()}{@render headLead?.(g)}{/snippet}
      {#snippet aside()}{@render headAside?.(g)}{/snippet}
      {@render cards(g)}
    </Group>
  {/if}
{/each}
