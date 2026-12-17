<script lang="ts">
import { type Question } from '@quotato/core/model/types';
import { createQuestion, renameQuestion } from '@quotato/core/model/ydoc';
import QuestionHints from './QuestionHints.svelte';
import type { ProjectSession } from './storage/project.svelte.ts';
import { strings } from './strings.ts';
import Button from './ui/Button.svelte';
import { enterSubmits, oneLine } from './ui/enterSubmits.ts';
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
  const words = oneLine(text);
  if (!words) return;
  session.write((doc) => (question ? renameQuestion(doc, question.id, words) : createQuestion(doc, words)));
  open = false;
}
</script>

<Sheet bind:open title={question ? strings.renameQuestion : strings.addQuestion} {fallback}>
  <form class="q-form" onsubmit={save}>
    <Field
      label={strings.question}
      hint={strings.questionHint}
      placeholder={strings.questionPlaceholder}
      rows={2}
      onkeydown={enterSubmits}
      bind:value={text}
      autofocus
      required
    />
    <QuestionHints {text} />
    <div class="q-form__actions">
      <Button variant="ghost" onclick={() => (open = false)}>{strings.cancel}</Button>
      <Button variant="primary" type="submit" disabled={session.mode !== 'writer'}>{strings.saveQuestion}</Button>
    </div>
  </form>
</Sheet>

