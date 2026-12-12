<script lang="ts">
import { MAX_QUESTIONS, type Question } from '@quotato/core/model/types';
import { deleteQuestion, filedUnder, listNotes, listQuestions } from '@quotato/core/model/ydoc';
import PageBar from '#lib/PageBar.svelte';
import QuestionSheet from '#lib/QuestionSheet.svelte';
import { useSession } from '#lib/session.ts';
import { strings } from '#lib/strings.ts';
import Button from '#lib/ui/Button.svelte';
import Chip from '#lib/ui/Chip.svelte';
import Empty from '#lib/ui/Empty.svelte';
import Menu from '#lib/ui/Menu.svelte';
import Sheet from '#lib/ui/Sheet.svelte';

// Home holds the questions for now; Next up comes with the screens it reads (ui-plan.md, Build order 9).
const session = useSession();
const writer = $derived(session.mode === 'writer');
let adding = $state(false);
let renaming = $state(false);
let deleting = $state(false);
let picked: Question | undefined = $state();

const questions = $derived.by(() => {
  if (session.version < 0) return [];
  const filed = listNotes(session.doc).map((n) => filedUnder(session.doc, n));
  return listQuestions(session.doc).map((q) => ({ ...q, count: filed.filter((f) => f.includes(q.id)).length }));
});
const pickedCount = $derived(questions.find((q) => q.id === picked?.id)?.count ?? 0);

let heading: HTMLElement | undefined = $state();
</script>

<PageBar />

<section class="section" aria-labelledby="questions">
  <h2 id="questions" class="heading" tabindex="-1" bind:this={heading}>{strings.questions}</h2>
  {#if questions.length === 0}
    <Empty icon="highlighter" text={strings.homeEmpty} />
  {:else}
    <ul class="q-list">
      {#each questions as q (q.id)}
        <li class="q-row">
          <Chip colour={q.colour}>Q{q.colour}</Chip>
          <div class="q-row__main">
            <div class="q-row__title">{q.text}</div>
            <div class="q-row__meta">{strings.noteCount(q.count)}</div>
          </div>
          <Menu
            label={strings.questionOptions}
            align="end"
            items={[
              { label: strings.rename, disabled: !writer, onselect: () => ((picked = q), (renaming = true)) },
              { label: strings.deleteQuestion, disabled: !writer, onselect: () => ((picked = q), (deleting = true)) },
            ]}
          >
            {#snippet trigger(props)}
              <Button {...props} icon="dots-three" label={strings.questionOptions} size="sm" />
            {/snippet}
          </Menu>
        </li>
      {/each}
    </ul>
  {/if}
  {#if questions.length < MAX_QUESTIONS}
    <div>
      <Button variant="primary" icon="plus" disabled={!writer} onclick={() => (adding = true)}>{strings.addQuestion}</Button>
    </div>
  {:else}
    <p class="empty">{strings.maxQuestions(MAX_QUESTIONS)}</p>
  {/if}
</section>

<QuestionSheet {session} bind:open={adding} fallback={heading} />
<QuestionSheet {session} bind:open={renaming} question={picked} />
<Sheet bind:open={deleting} title={`${strings.deleteQuestion}?`} fallback={heading}>
  <p class="why">“{picked?.text}”. {strings.deleteQuestionWhy(pickedCount)}</p>
  <div class="actions">
    <Button variant="ghost" onclick={() => (deleting = false)}>{strings.cancel}</Button>
    <Button
      variant="danger"
      disabled={!writer}
      onclick={() => {
        const q = picked;
        if (q) session.write((doc) => deleteQuestion(doc, q.id));
        deleting = false;
      }}
    >
      {strings.deleteQuestion}
    </Button>
  </div>
</Sheet>

<style>
  .section { display: grid; gap: var(--space-3); }
  .heading { margin: 0; font: var(--text-headline); }
  .section .q-list { max-width: calc(var(--measure) + 2 * var(--space-3)); }
  .empty { margin: 0; color: var(--ink-2); max-width: var(--measure); }
  .why { margin: 0 0 var(--space-6); color: var(--ink-2); }
  .actions { display: flex; justify-content: end; gap: var(--space-2); }
</style>
