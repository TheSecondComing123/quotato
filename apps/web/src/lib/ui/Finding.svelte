<script lang="ts">
import type { Snippet } from 'svelte';
import Icon from './Icon.svelte';

let { title, why, actions }: { title: string; why?: string; actions?: Snippet | undefined } = $props();
</script>

<div class="q-finding">
  <Icon name="info" />
  <div>
    <div class="q-finding__title">{title}</div>
    {#if why}<div class="q-finding__why">{why}</div>{/if}
  </div>
  {#if actions}<div class="q-finding__actions">{@render actions()}</div>{/if}
</div>
