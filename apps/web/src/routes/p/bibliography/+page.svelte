<script lang="ts">
import { listSources } from '@quotato/core/model/ydoc';
import PageBar from '#lib/PageBar.svelte';
import { useSession } from '#lib/session.ts';
import { strings } from '#lib/strings.ts';
import Empty from '#lib/ui/Empty.svelte';

// The entries, style switch and export come with the Bibliography screen (ui-plan.md, Build order 8).
const session = useSession();
const count = $derived(session.version >= 0 ? listSources(session.doc).length : 0);
</script>

<PageBar title={strings.bibliography} />
{#if count === 0}<Empty icon="book-bookmark" text={strings.bibliographyEmpty} />{/if}
