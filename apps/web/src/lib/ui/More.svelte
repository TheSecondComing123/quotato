<script lang="ts">
import { FOLD } from '../scale.ts';
import { strings } from '../strings.ts';
import Button from './Button.svelte';

// The foot of a group that drew only its first rows (scale.ts, fold).
let { left, onmore }: { left: number; onmore: () => void } = $props();
</script>

<div class="q-more"><Button variant="ghost" size="sm" flush icon="caret-down" onclick={onmore}>{strings.showMore(Math.min(left, FOLD))}</Button></div>
