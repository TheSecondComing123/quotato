<script lang="ts">
import type { ProjectSession } from '#lib/storage/project.svelte.ts';
import { strings } from '#lib/strings.ts';

let { session }: { session: ProjectSession } = $props();
</script>

{#if session.mode === 'writer'}
  {#if session.unsaved}
    <p role="alert">{strings.notSaved} <button onclick={() => session.retry()} disabled={session.saving > 0}>{strings.tryAgain}</button></p>
  {:else}
    <p aria-live="polite">{session.saving > 0 ? strings.saving : strings.saved}</p>
  {/if}
{/if}
