<script lang="ts">
import { type IconName, icons } from './icons.ts';

let { name }: { name: IconName } = $props();
const icon = $derived(icons[name]);
</script>

<svg class="q-icon" viewBox="0 0 256 256" aria-hidden="true">
  {#if icon.fill}<path d={icon.fill} opacity="0.2" />{/if}
  <path d={icon.line} />
</svg>
