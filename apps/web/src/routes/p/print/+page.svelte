<script lang="ts">
import { listNotes, listSources } from '@quotato/core/model/ydoc';
import { useSession } from '#lib/session.ts';
import { strings } from '#lib/strings.ts';

// The printable notes and bibliography come with the Print screen (ui-plan.md, Build order 10).
const session = useSession();
const empty = $derived(
  session.version >= 0 && listSources(session.doc).length === 0 && listNotes(session.doc).length === 0,
);
</script>

<h1 class="title">{session.title}</h1>
{#if empty}<p class="empty">{strings.printEmpty}</p>{/if}

<style>
  .title { margin: 0; font: var(--text-large-title); letter-spacing: var(--tracking-large-title); }
  .empty { margin: 0; color: var(--ink-2); }
</style>
