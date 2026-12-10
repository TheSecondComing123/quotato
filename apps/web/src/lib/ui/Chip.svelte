<script lang="ts">
import type { Snippet } from 'svelte';

// Colour slots 1 to 3 have a highlighter (ui-plan.md, Highlighter palette); later slots and Unsorted are neutral.
let { colour, children }: { colour?: number | undefined; children: Snippet } = $props();
</script>

<span class={['q-chip', colour && colour <= 3 && `q-chip--q${colour}`]}>{@render children()}</span>
