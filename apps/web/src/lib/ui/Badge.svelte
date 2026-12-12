<script lang="ts">
import type { Snippet } from 'svelte';
import Icon from './Icon.svelte';
import type { IconName } from './icons.ts';

let {
  tone,
  icon,
  children,
}: { tone?: 'verified' | 'caution' | 'finding' | undefined; icon?: IconName; children: Snippet } = $props();
</script>

<span class={['q-badge', tone && `q-badge--${tone}`]}>
  {#if icon}<Icon name={icon} />{/if}
  {@render children()}
</span>
