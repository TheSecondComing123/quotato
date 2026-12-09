<script lang="ts">
import { purify } from './purify.ts';

let { html }: { html: string } = $props();
</script>

<!-- purify() keeps only citeproc's markup subset; this is the only {@html} in the app. -->
<span class="citation">{@html purify(html)}</span>
