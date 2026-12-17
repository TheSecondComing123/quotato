<script lang="ts">
import type { Project } from '@quotato/core/model/types';
import { readProject, setNhd } from '@quotato/core/model/ydoc';
import type { ProjectSession } from './storage/project.svelte.ts';
import { strings } from './strings.ts';
import Button from './ui/Button.svelte';
import { enterSubmits, oneLine } from './ui/enterSubmits.ts';
import Field from './ui/Field.svelte';
import Sheet from './ui/Sheet.svelte';

type Category = NonNullable<NonNullable<Project['nhd']>['category']>;
let { session, open = $bindable(false) }: { session: ProjectSession; open: boolean } = $props();
let nhd = $state(false);
let category: Category | '' = $state('');
let terms = $state('');

$effect(() => {
  if (!open) return;
  const now = readProject(session.doc).nhd;
  nhd = !!now;
  category = now?.category ?? '';
  terms = now?.requiredTerms.join(', ') ?? '';
});

function save(e: SubmitEvent) {
  e.preventDefault();
  const requiredTerms = terms.split(',').map(oneLine).filter(Boolean);
  session.write((doc) => setNhd(doc, nhd ? { ...(category && { category }), requiredTerms } : undefined));
  open = false;
}
</script>

<Sheet bind:open title={strings.projectSettings}>
  <form class="q-form" onsubmit={save}>
    <div>
      <label class="q-check"><input type="checkbox" bind:checked={nhd} />{strings.nhdProject}</label>
      <p class="q-hint">{strings.nhdWhy}</p>
    </div>
    {#if nhd}
      <label>
        {strings.nhdCategory}
        <select aria-label={strings.nhdCategory} bind:value={category}>
          <option value="">{strings.notChosen}</option>
          {#each Object.entries(strings.nhdCategories) as [value, name]}<option {value}>{name}</option>{/each}
        </select>
      </label>
      <Field label={strings.themeWords} hint={strings.themeWordsHint} placeholder={strings.themeWordsExample} rows={2} onkeydown={enterSubmits} bind:value={terms} />
    {/if}
    <div class="q-form__actions">
      <Button variant="ghost" onclick={() => (open = false)}>{strings.cancel}</Button>
      <Button variant="primary" type="submit" disabled={session.mode !== 'writer'}>{strings.saveSettings}</Button>
    </div>
  </form>
</Sheet>
