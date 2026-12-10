<script lang="ts">
// Always beside the question's words: the colour is never the only cue.
let { colour }: { colour?: number | undefined } = $props();
</script>

<span class={['q-dot', colour && colour <= 3 && `q-dot--q${colour}`]}></span>
