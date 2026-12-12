<script lang="ts">
import type { SpeakerForm } from '@quotato/core/model/forms';
import { strings } from './strings.ts';

// V6 Indirect quotes: the words are someone the source quotes. A last name makes the quote theirs; the copy then
// cites them through the source.
let { value = $bindable() }: { value: SpeakerForm } = $props();
const started = $derived(Object.values(value).some((v) => v.trim()));
</script>

<fieldset>
  <legend>{strings.saidBy}</legend>
  <label>{strings.speakerFirst}<input bind:value={value.first} /></label>
  <label>{strings.speakerLast}<input bind:value={value.last} required={started} /></label>
  {#if value.last.trim()}
    <label>{strings.saidWhere}<input bind:value={value.title} /></label>
    <label>{strings.saidYear}<input inputmode="numeric" pattern={'\\d{1,4}'} bind:value={value.year} /></label>
  {/if}
</fieldset>
