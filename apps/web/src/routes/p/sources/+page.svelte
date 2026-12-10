<script lang="ts">
import Sources from '#lib/Sources.svelte';
import { useSession } from '#lib/session.ts';
import { strings } from '#lib/strings.ts';

// The PoC's source list until the Sources screen is built (ui-plan.md, Build order 5).
const session = useSession();
</script>

<h1 class="title">{strings.sources}</h1>
<Sources {session} full />

<style>
  .title { margin: 0; font: var(--text-large-title); letter-spacing: var(--tracking-large-title); }
</style>
