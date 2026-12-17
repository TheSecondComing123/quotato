<script lang="ts">
import { MAX_QUESTIONS } from '@quotato/core/model/types';
import type { Snippet } from 'svelte';

// Every question slot (1 to MAX_QUESTIONS) has its own tint (ui-plan.md, Highlighter palette). The words in the chip
// carry the meaning; Unsorted, and a question past the last slot (colour 0), are neutral.
let { colour, children }: { colour?: number | undefined; children: Snippet } = $props();
</script>

<span class={['q-chip', colour && colour <= MAX_QUESTIONS && `q-chip--q${colour}`]}>{@render children()}</span>
