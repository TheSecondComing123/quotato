<script lang="ts">
import { MAX_QUESTIONS } from '@quotato/core/model/types';

// Always beside the question's words: the colour is never the only cue.
let { colour }: { colour?: number | undefined } = $props();
</script>

<span class={['q-dot', colour && colour <= MAX_QUESTIONS && `q-dot--q${colour}`]}></span>
