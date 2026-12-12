<script lang="ts">
import { BOXES, type Box, FORM_KINDS, type FormFields } from '@quotato/core/model/forms';
import type { ID } from '@quotato/core/model/types';
import { untrack } from 'svelte';
import { strings } from '#lib/strings.ts';
import Button from '#lib/ui/Button.svelte';

// R2 and plan V3: a guided form per kind. Which boxes a kind shows lives in the core (BOXES), with what
// each one writes.
let {
  initial,
  collections = [],
  disabled = false,
  onsave,
  oncancel,
}: {
  initial: FormFields;
  collections?: { id: ID; title: string }[]; // the project's collections, for "Part of a collection"
  disabled?: boolean;
  onsave: (f: FormFields) => void;
  oncancel: () => void;
} = $props();
// The form edits a copy taken when it opens.
let f = $state(untrack(() => $state.snapshot(initial)));

type TextBox = Exclude<Box, 'posted'> | 'interviewer';
// Where a reader finds the source again, kept apart from what the source is (its date included).
const FOUND = new Set<Box>([
  'archive',
  'archivePlace',
  'collection',
  'location',
  'uploader',
  'posted',
  'doi',
  'isbn',
  'url',
]);
const SMALL = new Set<Box>(['volume', 'issue', 'pages', 'duration']);
// Boxes in the kind's order, small ones side by side.
const rows = (boxes: Box[]) => {
  const out: Box[][] = [];
  for (const b of boxes) {
    const last = out.at(-1);
    if (SMALL.has(b) && last && SMALL.has(last[0] as Box)) last.push(b);
    else out.push([b]);
  }
  return out;
};
const work = $derived(rows(BOXES[f.kind].filter((b) => !FOUND.has(b))));
const found = $derived(rows(BOXES[f.kind].filter((b) => FOUND.has(b))));
const label = (b: TextBox) => strings.boxLabels[f.kind]?.[b] ?? strings.boxes[b];
const person = $derived(strings.peopleLabels[f.kind] ?? strings.authorWord);
const who = (i: number) => (f.kind === 'interview' ? strings.interviewee : `${person} ${i + 1}`);
const seasons = $derived(f.kind === 'article-journal' || f.kind === 'article-magazine');
const day = $derived(f.kind !== 'book' && f.kind !== 'article-journal');
</script>

{#snippet text(b: TextBox)}
  <label>{label(b)} <input bind:value={f[b]} placeholder={strings.boxHints[b] ?? ''} /></label>
{/snippet}

{#snippet boxes(list: Box[][])}
  {#each list as group (group.join())}
    {#if group[0] === 'posted'}
      <div class="q-form__row">
        <label>{strings.postedYear} <input size="5" inputmode="numeric" bind:value={f.postedYear} /></label>
        {@render month(f.postedMonth, (v) => (f.postedMonth = v), strings.postedMonth, false)}
        <label>{strings.postedDay} <input size="3" inputmode="numeric" bind:value={f.postedDay} /></label>
      </div>
    {:else if group.length > 1}
      <div class="q-form__row">{#each group as b (b)}{@render text(b as TextBox)}{/each}</div>
    {:else}
      {@render text(group[0] as TextBox)}
    {/if}
  {/each}
{/snippet}

{#snippet month(value: string, set: (v: string) => void, name: string, withSeasons: boolean)}
  <label>
    {name}
    <select aria-label={name} {value} onchange={(e) => set(e.currentTarget.value)}>
      <option value=""></option>
      {#each strings.months as m, i}<option value={String(i + 1)}>{m}</option>{/each}
      {#if withSeasons}
        {#each strings.seasons as s, i}<option value="s{i + 1}">{s}</option>{/each}
      {/if}
    </select>
  </label>
{/snippet}

<form
  class="source-form q-form"
  onsubmit={(e) => {
    e.preventDefault();
    onsave($state.snapshot(f));
  }}
>
  <section class="q-form__section">
    <h3>{strings.formWork}</h3>
    <label>
      {strings.kind}
      <select aria-label={strings.kind} bind:value={f.kind}>
        {#each FORM_KINDS as k}<option value={k}>{strings.kindNames[k]}</option>{/each}
      </select>
    </label>

    {#each f.people as p, i}
      <fieldset>
        <legend>{who(i)}</legend>
        <input aria-label="{who(i)} {strings.firstNames}" placeholder={strings.firstNames} bind:value={p.given} />
        <input aria-label="{who(i)} {strings.lastName}" placeholder={strings.lastName} bind:value={p.family} />
      </fieldset>
    {/each}
    {#if f.kind !== 'interview'}
      <Button size="sm" variant="ghost" flush icon="plus" onclick={() => f.people.push({ given: '', family: '' })}>
        {strings.addPerson(person)}
      </Button>
    {/if}

    {@render boxes(work)}

    {#if f.kind === 'interview'}
      <label>
        {strings.interviewKind}
        <select aria-label={strings.interviewKind} bind:value={f.genre}>
          {#each Object.entries(strings.interviewKinds) as [k, name]}<option value={k}>{name}</option>{/each}
        </select>
      </label>
      <label class="q-check"><input type="checkbox" bind:checked={f.byMe} /> {strings.byMe}</label>
      {#if !f.byMe}{@render text('interviewer')}{/if}
    {/if}

    <div class="q-form__row">
      <label>{strings.year} <input size="5" inputmode="numeric" bind:value={f.year} /></label>
      {@render month(f.month, (v) => (f.month = v), strings.month, seasons)}
      {#if day}
        <label>{strings.day} <input size="3" inputmode="numeric" bind:value={f.day} /></label>
      {/if}
    </div>
  </section>

  <section class="q-form__section">
    <h3>{strings.formFound}</h3>
    {#if collections.length && f.kind !== 'collection'}
      <label>
        {strings.partOf}
        <select aria-label={strings.partOf} bind:value={f.partOf}>
          <option value="">{strings.notInCollection}</option>
          {#each collections as c (c.id)}<option value={c.id}>{c.title}</option>{/each}
        </select>
      </label>
    {/if}
    {@render boxes(found)}
  </section>

  <div class="q-form__actions">
    <Button variant="ghost" onclick={oncancel}>{strings.cancel}</Button>
    <Button variant="primary" type="submit" {disabled}>{strings.saveSource}</Button>
  </div>
</form>
