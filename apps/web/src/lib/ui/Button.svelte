<script lang="ts">
import type { Snippet } from 'svelte';
import type { HTMLButtonAttributes } from 'svelte/elements';
import Icon from './Icon.svelte';
import type { IconName } from './icons.ts';
import { tooltip } from './tooltip.ts';

type Props = HTMLButtonAttributes & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm';
  flush?: boolean;
  icon?: IconName;
  /** An icon-only button's name, shown as its tooltip too. */
  label?: string;
  tooltipSide?: 'bottom' | 'right';
  children?: Snippet;
};
let {
  variant,
  size,
  flush,
  icon,
  label,
  tooltipSide,
  children,
  class: extra,
  type = 'button',
  ...rest
}: Props = $props();
</script>

<button
  {...rest}
  {type}
  class={[
    'q-btn',
    `q-btn--${variant ?? (children ? 'secondary' : 'ghost')}`,
    size && `q-btn--${size}`,
    flush && 'q-btn--flush',
    !children && 'q-btn--icon',
    extra,
  ]}
  aria-label={children ? undefined : label}
  {@attach !children && label ? tooltip(label, tooltipSide) : null}
>
  {#if icon}<Icon name={icon} />{/if}
  {@render children?.()}
</button>
