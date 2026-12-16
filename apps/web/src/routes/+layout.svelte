<script lang="ts">
import '#lib/styles/tokens.css';
import '#lib/styles/bundle.css';
import { strings } from '#lib/strings.ts';
import Button from '#lib/ui/Button.svelte';
import { register, reload, update } from '#lib/update.svelte.ts';

let { children } = $props();
$effect(() => void register());
</script>

<svelte:head><title>{strings.appName}</title></svelte:head>

{@render children()}
{#if update.ready}
  <div class="q-update" role="status">
    <p>{strings.newVersion}</p>
    <Button size="sm" variant="primary" onclick={reload}>{strings.reload}</Button>
  </div>
{/if}
