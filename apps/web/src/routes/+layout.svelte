<script lang="ts">
import '#lib/styles/tokens.css';
import '#lib/styles/bundle.css';
import { strings } from '#lib/strings.ts';
import Button from '#lib/ui/Button.svelte';
import { prefs } from '#lib/ui/prefs.svelte.ts';
import { register, reload, update } from '#lib/update.svelte.ts';

let { children } = $props();
$effect(() => void register());
$effect(() => {
  document.documentElement.dataset.density = prefs.density;
});
</script>

{@render children()}
{#if update.ready}
  <div class="q-update" role="status">
    <p>{strings.newVersion}</p>
    <Button size="sm" variant="primary" onclick={reload}>{strings.reload}</Button>
  </div>
{/if}
