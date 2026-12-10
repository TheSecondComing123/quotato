<script lang="ts">
import { listSources } from '@quotato/core/model/ydoc';
import { useSession } from '#lib/session.ts';
import { strings } from '#lib/strings.ts';

// The entries, style switch and export come with the Bibliography screen (ui-plan.md, Build order 8).
const session = useSession();
const count = $derived(session.version >= 0 ? listSources(session.doc).length : 0);
</script>

<h1 class="title">{strings.bibliography}</h1>
{#if count === 0}<p class="empty">{strings.bibliographyEmpty}</p>{/if}

<style>
  .title { margin: 0; font: var(--text-large-title); letter-spacing: var(--tracking-large-title); }
  .empty { margin: 0; color: var(--ink-2); max-width: var(--measure); }
</style>
