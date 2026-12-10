<script lang="ts">
import type { HTMLInputAttributes } from 'svelte/elements';
import Icon from './Icon.svelte';
import type { IconName } from './icons.ts';

type Props = Omit<HTMLInputAttributes, 'size'> & {
  label: string;
  /** For a field whose icon and placeholder say what it is, like search; the label is still its name. */
  hideLabel?: boolean;
  hint?: string;
  icon?: IconName;
  size?: 'lg';
};
let { label, hideLabel, hint, icon, size, value = $bindable(), ...rest }: Props = $props();
const id = $props.id();
</script>

<div>
  {#if !hideLabel}<label class="q-label" for={id}>{label}</label>{/if}
  <div class={['q-field', size && `q-field--${size}`]}>
    {#if icon}<Icon name={icon} />{/if}
    <input
      {...rest}
      {id}
      bind:value
      aria-label={hideLabel ? label : undefined}
      aria-describedby={hint ? `${id}-hint` : undefined}
    />
  </div>
  {#if hint}<p class="q-hint" id="{id}-hint">{hint}</p>{/if}
</div>
