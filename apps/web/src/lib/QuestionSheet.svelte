<script lang="ts">
import { type Question } from '@quotato/core/model/types';
import { createQuestion, renameQuestion } from '@quotato/core/model/ydoc';
import QuestionHints from './QuestionHints.svelte';
import type { ProjectSession } from './storage/project.svelte.ts';
import { strings } from './strings.ts';
import Button from './ui/Button.svelte';
import Field from './ui/Field.svelte';
import Sheet from './ui/Sheet.svelte';

// Adds a question, or renames one.
let {
  session,
  open = $bindable(false),
  question,
  fallback,
}: {
  session: ProjectSession;
  open: boolean;
  question?: Question | undefined;
  fallback?: HTMLElement | undefined;
} = $props();
let text = $state('');

$effect(() => {
  if (open) text = question?.text ?? '';
});

function save(e: SubmitEvent) {
  e.preventDefault();
  const words = text.trim();
  if (!words) return;
  session.write((doc) => (question ? renameQuestion(doc, question.id, words) : createQuestion(doc, words)));
  open = false;
}
</script>

<Sheet bind:open title={question ? strings.renameQuestion : strings.addQuestion} {fallback}>
  <form class="form" onsubmit={save}>
    <Field
      label={strings.question}
      hint={strings.questionHint}
      placeholder={strings.questionPlaceholder}
      bind:value={text}
      autofocus
      required
    />
    <QuestionHints {text} />
    <div class="actions">
      <Button variant="ghost" onclick={() => (open = false)}>{strings.cancel}</Button>
      <Button variant="primary" type="submit" disabled={session.mode !== 'writer'}>{strings.saveQuestion}</Button>
    </div>
  </form>
</Sheet>

<style>
  .form { display: grid; gap: var(--space-6); }
  .actions { display: flex; justify-content: end; gap: var(--space-2); }
</style>
