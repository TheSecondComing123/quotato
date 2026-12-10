<script lang="ts">
import Icon from './Icon.svelte';
import type { IconName } from './icons.ts';

let { icon, text }: { icon: IconName; text: string } = $props();
</script>

<div class="q-empty">
  <span class="q-empty__icon"><Icon name={icon} /></span>
  <p class="q-empty__text">{text}</p>
</div>
