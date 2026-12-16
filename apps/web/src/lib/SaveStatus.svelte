<script lang="ts">
import type { ProjectSession } from '#lib/storage/project.svelte.ts';
import { strings } from '#lib/strings.ts';

// quiet: the project's storage badge already says where it is, so "Saved" and "Saving…" are announced, not shown.
// "Not saved" always shows.
let { session, quiet = false }: { session: ProjectSession; quiet?: boolean } = $props();
</script>

{#if session.mode === 'writer'}
  {#if session.unsaved}
    <p role="alert">{strings.notSaved} <button onclick={() => session.retry()} disabled={session.saving > 0}>{strings.tryAgain}</button></p>
  {:else}
    <p aria-live="polite" class:quiet>{session.saving > 0 ? strings.saving : strings.saved}</p>
  {/if}
{/if}

<style>
  .quiet { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>
