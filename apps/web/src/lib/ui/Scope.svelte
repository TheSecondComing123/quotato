<script lang="ts">
import { strings } from '../strings.ts';
import Button from './Button.svelte';
import Chip from './Chip.svelte';
import Icon from './Icon.svelte';

// What the list below is showing, once it is narrowed (a search or a filter; until then the summary above says it): "34 of 150 sources", each applied filter with an x, and one way to clear them.
// A live region, so a screen reader hears the count change as the student types or filters.
let {
  shown,
  total,
  noun,
  filters = [],
  onremove,
  onclear,
}: {
  shown: number;
  total: number;
  noun: readonly [one: string, many: string];
  filters?: { key: string; label: string; colour?: number | undefined }[];
  onremove: (key: string) => void;
  onclear: () => void;
} = $props();
</script>

{#if filters.length || shown !== total}
<div class="q-scope" role="status">
  <span class="q-scope__count">{strings.scopeSome(shown, total, noun)}</span>
  {#each filters as f (f.key)}
    <button type="button" class="q-scope__tag" aria-label={strings.removeFilter(f.label)} onclick={() => onremove(f.key)}>
      {#if f.colour}<Chip colour={f.colour}>Q{f.colour}</Chip>{:else}{f.label}{/if}
      <Icon name="x" />
    </button>
  {/each}
  {#if filters.length > 1}<Button variant="ghost" size="sm" onclick={onclear}>{strings.clearFilters}</Button>{/if}
</div>
{/if}
