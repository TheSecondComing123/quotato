<script lang="ts">
import { type Snippet, tick } from 'svelte';
import Button from './Button.svelte';

// A modal <dialog>: the browser traps focus, closes on Esc and puts focus back where it was.
// When what opened it is gone by the time it closes (the row it deleted, or "Add a question" after the
// eighth), focus goes to `fallback` instead of the page.
let {
  open = $bindable(false),
  title,
  fallback,
  children,
}: { open: boolean; title: string; fallback?: HTMLElement | undefined; children: Snippet } = $props();
const id = $props.id();
let el: HTMLDialogElement;
let opener: Element | null = null;

$effect(() => {
  if (open && !el.open) {
    opener = document.activeElement;
    el.showModal();
  } else if (!open && el.open) {
    el.close();
    tick().then(() => {
      if (opener && !opener.isConnected) fallback?.focus();
    });
  }
});
</script>

<dialog bind:this={el} class="q-sheet" aria-labelledby={id} onclose={() => (open = false)}>
  <header class="q-sheet__head">
    <h2 {id} class="q-sheet__title">{title}</h2>
    <Button icon="x" label="Close" size="sm" onclick={() => (open = false)} />
  </header>
  {@render children()}
</dialog>
