<script lang="ts">
import type { Copy } from '@quotato/core/model/ydoc';
import type { Mode } from './cite.ts';
import { strings } from './strings.ts';
import Button from './ui/Button.svelte';
import Finding from './ui/Finding.svelte';

// V6: a citation copied before now renders differently; the copy in the paper is out of date.
let { stale, recopy }: { stale: { copy: Copy; now: string }[]; recopy: (c: Copy) => void } = $props();
</script>

{#if stale.length}
  <ul class="stale">
    {#each stale as s (`${s.copy.mode}@${s.copy.via ?? ''} ${s.copy.locator?.label ?? ''} ${s.copy.locator?.value ?? ''}`)}
      <li data-stale={s.copy.mode}>
        <Finding
          title={strings.staleCopy(s.copy.mode as Mode, s.copy.locator?.value)}
          why={strings.staleWas(s.copy.text, s.now)}
        >
          {#snippet actions()}
            <Button size="sm" icon="copy" onclick={() => recopy(s.copy)}>{strings.copyNew}</Button>
          {/snippet}
        </Finding>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .stale { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
</style>
