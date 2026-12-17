<script lang="ts">
import type { HTMLInputAttributes, HTMLTextareaAttributes } from 'svelte/elements';
import Icon from './Icon.svelte';
import type { IconName } from './icons.ts';

type Props = Omit<HTMLInputAttributes, 'size'> & {
  label: string;
  /** For a field whose icon and placeholder say what it is, like search; the label is still its name. */
  hideLabel?: boolean;
  hint?: string;
  icon?: IconName;
  size?: 'lg';
  /** A text field longer than a line: it shows at least this many lines, grows as the text does, and scrolls past eight. */
  rows?: number;
  /** Classes for the field's own wrapper, to place it in a row. */
  class?: string;
};
let { label, hideLabel, hint, icon, size, rows, value = $bindable(), class: extra, ...rest }: Props = $props();
const id = $props.id();
const area = $derived(rest as HTMLTextareaAttributes);
</script>

<div class={extra}>
  {#if !hideLabel}<label class="q-label" for={id}>{label}</label>{/if}
  <div class={['q-field', size && `q-field--${size}`, rows && 'q-field--area']}>
    {#if icon}<Icon name={icon} />{/if}
    {#if rows}
      <textarea
        {...area}
        {id}
        {rows}
        style:--rows={rows}
        bind:value
        aria-label={hideLabel ? label : undefined}
        aria-describedby={hint ? `${id}-hint` : undefined}
      ></textarea>
    {:else}
      <input
        {...rest}
        {id}
        bind:value
        aria-label={hideLabel ? label : undefined}
        aria-describedby={hint ? `${id}-hint` : undefined}
      />
    {/if}
  </div>
  {#if hint}<p class="q-hint" id="{id}-hint">{hint}</p>{/if}
</div>
