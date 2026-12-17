<script lang="ts">
import { strings } from '../strings.ts';
import Button from './Button.svelte';
import Chip from './Chip.svelte';
import Popover from './Popover.svelte';

// The Filter button of a list screen: facets with live counts. A count follows the other filters, so a value that
// would show nothing reads 0 and is dimmed (still tickable when it is ticked, so it can be taken off). The applied
// filters also show in the Scope line, where each can be removed.
export type Facet = {
  key: string;
  label: string;
  options: { value: string; label: string; count: number; colour?: number | undefined }[];
};
let { facets, selected = $bindable() }: { facets: Facet[]; selected: Record<string, string[]> } = $props();
const active = $derived(Object.values(selected).reduce((n, v) => n + v.length, 0));
function toggle(key: string, value: string, on: boolean) {
  const rest = (selected[key] ?? []).filter((v) => v !== value);
  selected = { ...selected, [key]: on ? [...rest, value] : rest };
}
</script>

<Popover label={strings.filtersLabel}>
  {#snippet trigger(props)}
    <Button {...props} icon="funnel-simple">{strings.filter}{#if active}<span class="q-btn__n">{active}</span>{/if}</Button>
  {/snippet}
  {#snippet children()}
    <div class="q-facets">
      {#each facets as facet (facet.key)}
        <fieldset class="q-facet">
          <legend>{facet.label}</legend>
          {#each facet.options as o (o.value)}
            {@const on = selected[facet.key]?.includes(o.value) ?? false}
            <label class="q-facet__opt" data-zero={o.count === 0 && !on ? '' : undefined} title={o.count === 0 && !on ? strings.noneWithFilters : undefined}>
              <input type="checkbox" checked={on} disabled={o.count === 0 && !on} onchange={(e) => toggle(facet.key, o.value, e.currentTarget.checked)} />
              {#if o.colour}<Chip colour={o.colour}>Q{o.colour}</Chip>{/if}
              <span class="q-facet__label">{o.label}</span>
              <span class="q-facet__n">{o.count}</span>
            </label>
          {/each}
        </fieldset>
      {/each}
      {#if active}<Button variant="ghost" size="sm" flush onclick={() => (selected = {})}>{strings.clearFilters}</Button>{/if}
    </div>
  {/snippet}
</Popover>
