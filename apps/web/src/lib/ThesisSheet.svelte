<script lang="ts">
import { missingTerms } from '@quotato/core/ladder/hints';
import type { LadderStep } from '@quotato/core/model/types';
import { climb, readProject } from '@quotato/core/model/ydoc';
import type { ProjectSession } from './storage/project.svelte.ts';
import { strings } from './strings.ts';
import Button from './ui/Button.svelte';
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
    claim: claim.trim(),
    reasons: reasons.map((r) => r.trim()).filter(Boolean),
    significance: significance.trim(),
    final: false,
  };
  if (!step.claim) return;
  session.write((doc) => climb(doc, step));
  open = false;
}
</script>

<Sheet bind:open title={strings.workingThesis}>
  <form class="form" onsubmit={save}>
    <Field label={strings.thesisClaim} hint={strings.thesisClaimHint} placeholder={strings.thesisClaimExample} bind:value={claim} autofocus required />
    <fieldset>
      <legend class="q-label">{strings.thesisReasons}</legend>
      {#each reasons as _, i}
        <Field label="{strings.thesisReason} {i + 1}" hideLabel placeholder={strings.thesisReasonExamples[i]} bind:value={reasons[i]} />
      {/each}
    </fieldset>
    <Field label={strings.thesisSignificance} hint={strings.thesisSignificanceHint} placeholder={strings.thesisSignificanceExample} bind:value={significance} />
    {#if terms.length}
      <p class="q-caption" role="status">{missing.length ? strings.thesisMissing(missing) : strings.thesisHasTerms}</p>
    {/if}
    <div class="actions">
      <Button variant="ghost" onclick={() => (open = false)}>{strings.cancel}</Button>
      <Button variant="primary" type="submit" disabled={session.mode !== 'writer'}>{strings.save}</Button>
    </div>
  </form>
</Sheet>

<style>
  .form { display: grid; gap: var(--space-4); }
  fieldset { display: grid; gap: var(--space-2); margin: 0; padding: 0; border: 0; }
  .actions { display: flex; justify-content: end; gap: var(--space-2); }
</style>
