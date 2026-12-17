<script lang="ts">
import { missingTerms } from '@quotato/core/ladder/hints';
import type { LadderStep } from '@quotato/core/model/types';
import { climb, readProject } from '@quotato/core/model/ydoc';
import type { ProjectSession } from './storage/project.svelte.ts';
import { strings } from './strings.ts';
import Button from './ui/Button.svelte';
import { enterSubmits, oneLine } from './ui/enterSubmits.ts';
import Field from './ui/Field.svelte';
import Sheet from './ui/Sheet.svelte';

type Thesis = Extract<LadderStep, { kind: 'thesis' }>;
// The working thesis in three slots (V9 item 3); each save is a new version on the ladder, for the process paper.
let {
  session,
  open = $bindable(false),
  thesis,
}: { session: ProjectSession; open: boolean; thesis?: Thesis | undefined } = $props();
let claim = $state('');
let reasons = $state(['', '', '']);
let significance = $state('');

$effect(() => {
  if (!open) return;
  claim = thesis?.claim ?? '';
  reasons = [0, 1, 2].map((i) => thesis?.reasons[i] ?? '');
  significance = thesis?.significance ?? '';
});

const terms = $derived(session.version >= 0 ? (readProject(session.doc).nhd?.requiredTerms ?? []) : []);
const missing = $derived(missingTerms(terms, [claim, ...reasons, significance].join(' ')));

function save(e: SubmitEvent) {
  e.preventDefault();
  const step = {
    kind: 'thesis' as const,
    claim: oneLine(claim),
    reasons: reasons.map(oneLine).filter(Boolean),
    significance: oneLine(significance),
    final: false,
  };
  if (!step.claim) return;
  session.write((doc) => climb(doc, step));
  open = false;
}
</script>

<Sheet bind:open title={strings.workingThesis}>
  <form class="q-form" onsubmit={save}>
    <Field label={strings.thesisClaim} hint={strings.thesisClaimHint} placeholder={strings.thesisClaimExample} rows={3} onkeydown={enterSubmits} bind:value={claim} autofocus required />
    <fieldset class="reasons">
      <legend class="q-label">{strings.thesisReasons}</legend>
      {#each reasons as _, i}
        <Field label="{strings.thesisReason} {i + 1}" hideLabel placeholder={strings.thesisReasonExamples[i]} rows={2} onkeydown={enterSubmits} bind:value={reasons[i]} />
      {/each}
    </fieldset>
    <Field label={strings.thesisSignificance} hint={strings.thesisSignificanceHint} placeholder={strings.thesisSignificanceExample} rows={3} onkeydown={enterSubmits} bind:value={significance} />
    {#if terms.length}
      <p class="q-caption" role="status">{missing.length ? strings.thesisMissing(missing) : strings.thesisHasTerms}</p>
    {/if}
    <div class="q-form__actions">
      <Button variant="ghost" onclick={() => (open = false)}>{strings.cancel}</Button>
      <Button variant="primary" type="submit" disabled={session.mode !== 'writer'}>{strings.saveThesis}</Button>
    </div>
  </form>
</Sheet>

<style>
  .reasons { grid-template-columns: 1fr; gap: var(--space-2); }
</style>
