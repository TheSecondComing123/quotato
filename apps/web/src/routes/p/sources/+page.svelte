<script lang="ts">
import PageBar from '#lib/PageBar.svelte';
import Sources from '#lib/Sources.svelte';
import { useSession } from '#lib/session.ts';
import { strings } from '#lib/strings.ts';

// The PoC's source list until the Sources screen is built (ui-plan.md, Build order 5).
const session = useSession();
</script>

<PageBar title={strings.sources} />
<Sources {session} full />
