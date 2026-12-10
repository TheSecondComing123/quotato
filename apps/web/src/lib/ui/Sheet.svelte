<script lang="ts">
import type { Snippet } from 'svelte';
import Button from './Button.svelte';

// A modal <dialog>: the browser traps focus, closes on Esc and puts focus back where it was.
let { open = $bindable(false), title, children }: { open: boolean; title: string; children: Snippet } = $props();
const id = $props.id();
let el: HTMLDialogElement;

$effect(() => {
  if (open && !el.open) el.showModal();
  else if (!open && el.open) el.close();
});
</script>

<dialog bind:this={el} class="q-sheet" aria-labelledby={id} onclose={() => (open = false)}>
  <header class="q-sheet__head">
    <h2 {id} class="q-sheet__title">{title}</h2>
    <Button icon="x" label="Close" size="sm" onclick={() => (open = false)} />
  </header>
  {@render children()}
</dialog>
