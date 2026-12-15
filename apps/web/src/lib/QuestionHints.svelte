<script lang="ts">
import { questionHints } from '@quotato/core/ladder/hints';
import { strings } from './strings.ts';

// V9 item 3: nudges under a question as it's written; the student decides.
let { text }: { text: string } = $props();
const hints = $derived(questionHints(text));
</script>

{#if hints.length}
  <ul class="hints">
    {#each hints as h (h)}<li class="q-caption">{strings.questionNudge[h]}</li>{/each}
  </ul>
{/if}

<style>
  .hints { display: grid; gap: var(--space-1); margin: var(--space-1) 0 0; padding: 0; list-style: none; }
</style>
