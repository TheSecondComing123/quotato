<script lang="ts">
import type { FormFields, FormKind } from '@quotato/core/model/forms';
import { untrack } from 'svelte';
import { strings } from '#lib/strings.ts';
import Button from '#lib/ui/Button.svelte';

// R2: manual entry for a book, a journal article or an interview. V3 adds every NHD kind (v1-plan.md, V3).
let {
  initial,
  disabled = false,
  onsave,
  oncancel,
}: { initial: FormFields; disabled?: boolean; onsave: (f: FormFields) => void; oncancel: () => void } = $props();
// The form edits a copy taken when it opens.
let f = $state(untrack(() => $state.snapshot(initial)));
const person = (i: number) => (f.kind === 'interview' ? strings.interviewee : strings.author(i + 1));
</script>

<form
  class="source-form q-form"
  onsubmit={(e) => {
    e.preventDefault();
    onsave($state.snapshot(f));
  }}
>
  <label>
    {strings.kind}
    <select aria-label={strings.kind} bind:value={f.kind}>
      {#each Object.entries(strings.kindNames) as [k, name]}<option value={k as FormKind}>{name}</option>{/each}
    </select>
  </label>

  {#each f.people as p, i}
    <fieldset>
      <legend>{person(i)}</legend>
      <input aria-label="{person(i)} {strings.firstNames}" placeholder={strings.firstNames} bind:value={p.given} />
      <input aria-label="{person(i)} {strings.lastName}" placeholder={strings.lastName} bind:value={p.family} />
    </fieldset>
  {/each}
  {#if f.kind !== 'interview'}
    <Button size="sm" variant="ghost" flush icon="plus" onclick={() => f.people.push({ given: '', family: '' })}>{strings.addAuthor}</Button>
    <label>{strings.title} <input bind:value={f.title} /></label>
  {/if}
  {#if f.kind === 'article-journal'}
    <label>{strings.journal} <input bind:value={f.container} /></label>
  {/if}
  {#if f.kind !== 'interview'}
    <div class="q-form__row">
      <label>{strings.volume} <input size="4" bind:value={f.volume} /></label>
      {#if f.kind === 'article-journal'}
        <label>{strings.issue} <input size="4" bind:value={f.issue} /></label>
        <label>{strings.pages} <input size="10" bind:value={f.pages} /></label>
      {/if}
    </div>
  {/if}
  {#if f.kind === 'book'}
    <label>{strings.publisher} <input bind:value={f.publisher} /></label>
  {/if}
  {#if f.kind !== 'article-journal'}
    <label>{f.kind === 'book' ? strings.city : strings.place} <input bind:value={f.place} /></label>
  {/if}
  {#if f.kind === 'interview'}
    <label>
      {strings.interviewKind}
      <select aria-label={strings.interviewKind} bind:value={f.genre}>
        {#each Object.entries(strings.interviewKinds) as [k, name]}<option value={k}>{name}</option>{/each}
      </select>
    </label>
    <label class="q-check"><input type="checkbox" bind:checked={f.byMe} /> {strings.byMe}</label>
  {/if}

  <div class="q-form__row">
  <label>{strings.year} <input size="5" inputmode="numeric" bind:value={f.year} /></label>
  <label>
    {strings.month}
    <select aria-label={strings.month} bind:value={f.month}>
      <option value=""></option>
      {#each strings.months as m, i}<option value={String(i + 1)}>{m}</option>{/each}
      {#if f.kind === 'article-journal'}
        {#each strings.seasons as s, i}<option value="s{i + 1}">{s}</option>{/each}
      {/if}
    </select>
  </label>
  {#if f.kind === 'interview'}
    <label>{strings.day} <input size="3" inputmode="numeric" bind:value={f.day} /></label>
  {/if}
  </div>

  {#if f.kind === 'article-journal'}
    <label>{strings.doi} <input bind:value={f.doi} /></label>
  {/if}
  {#if f.kind === 'book'}
    <label>{strings.isbn} <input bind:value={f.isbn} /></label>
  {/if}
  {#if f.kind !== 'interview'}
    <label>{strings.url} <input bind:value={f.url} /></label>
  {/if}

  <div class="q-form__actions">
    <Button variant="ghost" onclick={oncancel}>{strings.cancel}</Button>
    <Button variant="primary" type="submit" {disabled}>{strings.saveSource}</Button>
  </div>
</form>
