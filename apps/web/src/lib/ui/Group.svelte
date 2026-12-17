<script lang="ts">
import type { Snippet } from 'svelte';
import Icon from './Icon.svelte';

// A group of rows or cards: a sticky header with its name and count, and a caret that folds it. Folded, its rows
// are not in the page at all. Hold `open` in prefs (isOpen, setOpen) so it survives a visit.
let {
  label,
  count,
  open = true,
  ontoggle,
  lead,
  aside,
  level = 3,
  children,
}: {
  label: string;
  count: number;
  open?: boolean;
  ontoggle: (open: boolean) => void;
  /** Before the name: a question's chip. */
  lead?: Snippet;
  /** At the far end of the header: a link into the group. */
  aside?: Snippet;
  /** The heading level, where the group's name is a heading of the page (a document's sections are h2). */
  level?: 2 | 3 | 4;
  children: Snippet;
} = $props();
const id = $props.id();
</script>

<section class="q-group">
  <svelte:element this={`h${level}`} class="q-group__head">
    <button type="button" class="q-group__toggle" aria-expanded={open} aria-controls="{id}-body" onclick={() => ontoggle(!open)}>
      <Icon name="caret-right" />
      {@render lead?.()}
      <span class="q-group__label">{label}</span>
      <span class="q-group__count">{count}</span>
    </button>
    {@render aside?.()}
  </svelte:element>
  {#if open}<div id="{id}-body" class="q-group__body">{@render children()}</div>{/if}
</section>
