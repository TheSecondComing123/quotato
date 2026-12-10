<script lang="ts">
import type { Snippet } from 'svelte';
import Icon from './Icon.svelte';
import type { IconName } from './icons.ts';
import Popover, { type TriggerProps } from './Popover.svelte';

export type MenuItem = { label: string; icon?: IconName; kbd?: string; disabled?: boolean; onselect: () => void };

type Props = {
  label: string;
  trigger: Snippet<[TriggerProps]>;
  items: (MenuItem | 'separator')[];
  align?: 'start' | 'end';
  side?: 'bottom' | 'top';
};
let { label, trigger, items, align, side }: Props = $props();

// Arrows move through the items; Tab closes the menu and goes on from its trigger (WAI-ARIA menu button).
function onkeydown(e: KeyboardEvent & { currentTarget: HTMLDivElement }) {
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])')];
  const i = all.indexOf(document.activeElement as HTMLElement);
  const next = ({ ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 } as Record<string, number>)[e.key];
  if (next !== undefined) {
    e.preventDefault();
    all[(next + all.length) % all.length]?.focus();
  } else if (e.key === 'Tab') e.currentTarget.hidePopover();
}
</script>

<Popover {label} {trigger} {align} {side} role="menu" {onkeydown}>
  {#snippet children(close)}
    {#each items as item, i (i)}
      {#if item === 'separator'}
        <div class="q-menu__sep" role="separator"></div>
      {:else}
        <!-- Close first, so focus is back on the trigger before the item opens a sheet that returns to it. -->
        <button
          type="button"
          role="menuitem"
          tabindex="-1"
          class="q-menu__item"
          disabled={item.disabled}
          onclick={() => {
            close();
            item.onselect();
          }}
        >
          {#if item.icon}<Icon name={item.icon} />{/if}
          <span>{item.label}</span>
          {#if item.kbd}<kbd class="q-kbd">{item.kbd}</kbd>{/if}
        </button>
      {/if}
    {/each}
  {/snippet}
</Popover>
