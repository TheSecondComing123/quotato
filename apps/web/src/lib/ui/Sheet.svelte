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
    // It grows from what opened it: the opener's centre, measured from the viewport's centre, where the sheet sits.
    const at = opener === document.body ? undefined : opener?.getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    el.style.setProperty('--from-x', at ? `${at.left + at.width / 2 - clientWidth / 2}px` : '0px');
    el.style.setProperty('--from-y', at ? `${at.top + at.height / 2 - clientHeight / 2}px` : '0px');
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
