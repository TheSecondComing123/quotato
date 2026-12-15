<script lang="ts">
import { readingText } from '@quotato/core/cite/note';
import type { Note } from '@quotato/core/model/types';
import { editThinking, listNotes } from '@quotato/core/model/ydoc';
import { overlaps } from '@quotato/core/notes/overlap';
import type { ProjectSession } from './storage/project.svelte.ts';
import { strings } from './strings.ts';
import Button from './ui/Button.svelte';
import Seg from './ui/Seg.svelte';
import Sheet from './ui/Sheet.svelte';

// A note's thinking (concept, Note anatomy): a paraphrase or the student's own idea. Blind paraphrase (plan V9
// item 2) hides the quote while they write, Peek always there; words shared with the quote are marked, no score.
let { session, note = $bindable() }: { session: ProjectSession; note: Note | undefined } = $props();
let open = $state(false);
let text = $state('');
let kind = $state<'paraphrase' | 'idea'>('idea');
let blind = $state(false);
let peek = $state(false);
let editor: ReturnType<typeof editThinking> | undefined;
// Offered once a student has written three paraphrases and hidden none (concept, Progressive disclosure).
let offer = $state(false);

$effect(() => {
  if (!note) return;
  editor = editThinking(session.doc, note.id);
  text = editor.base;
  kind = note.thinking?.kind ?? (note.evidence ? 'idea' : 'paraphrase');
  blind = note.thinking?.blind ?? false;
  peek = false;
  const thoughts = listNotes(session.doc).flatMap((n) => (n.thinking ? [n.thinking] : []));
  offer = !thoughts.some((t) => t.blind) && thoughts.filter((t) => t.kind === 'paraphrase' && t.text).length >= 3;
  open = true;
});
$effect(() => {
  if (!open) note = undefined;
});

const quote = $derived(note?.evidence ? readingText(note.evidence.quote) : '');
const checking = $derived(kind === 'paraphrase' && !!quote);
const hidden = $derived(checking && blind && !peek);
// The paraphrase cut into plain runs and runs shared with the quote.
const parts = $derived.by(() => {
  if (!checking) return [];
  const out: { text: string; shared: boolean }[] = [];
  let at = 0;
  for (const [s, e] of overlaps(quote, text)) {
    if (s > at) out.push({ text: text.slice(at, s), shared: false });
    out.push({ text: text.slice(s, e), shared: true });
    at = e;
  }
  if (out.length && at < text.length) out.push({ text: text.slice(at), shared: false });
  return out;
});

function save(e: SubmitEvent) {
  e.preventDefault();
  const ed = editor;
  if (!ed) return;
  session.write((doc) => ed.save(doc, text.trim(), kind, checking && blind));
  open = false;
}
</script>

<Sheet bind:open title={strings.yourThinking}>
  <form class="q-form" onsubmit={save}>
    {#if quote}
      <Seg
        label={strings.thinkingKind}
        options={[
          { value: 'paraphrase', label: strings.paraphrase },
          { value: 'idea', label: strings.yourIdea },
        ]}
        bind:value={kind}
      />
      {#if hidden}
        <div class="hidden">
          <p class="q-caption">{strings.quoteHidden}</p>
          <Button size="sm" onclick={() => (peek = true)}>{strings.peek}</Button>
        </div>
      {:else}
        <blockquote class="q-note__quote">“{quote}”</blockquote>
        {#if checking && blind}
          <Button size="sm" variant="ghost" onclick={() => (peek = false)}>{strings.hideAgain}</Button>
        {/if}
      {/if}
      {#if kind === 'paraphrase'}
        <label class="q-check">
          <input type="checkbox" bind:checked={blind} onchange={() => (peek = false)} />
          {strings.blindParaphrase}
        </label>
        {#if offer && !blind}<p class="q-caption">{strings.blindOffer}</p>{/if}
      {/if}
    {/if}
    <label>
      {kind === 'paraphrase' ? strings.inYourWords : strings.yourThinking}
      <textarea rows="4" bind:value={text}></textarea>
    </label>
    {#if parts.length}
      <section aria-label={strings.sharedWords}>
        <p class="q-caption">{strings.sharedWordsWhy}</p>
        <p class="q-note__thought">
          {#each parts as p}{#if p.shared}<mark>{p.text}</mark>{:else}{p.text}{/if}{/each}
        </p>
      </section>
    {/if}
    <div class="actions">
      <Button onclick={() => (open = false)}>{strings.cancel}</Button>
      <Button variant="primary" type="submit" disabled={session.mode !== 'writer'}>{strings.save}</Button>
    </div>
  </form>
</Sheet>

<style>
  .hidden { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-3); border-radius: var(--radius-sm); background: var(--surface-sunken); }
  .hidden p { margin: 0; }
  blockquote { margin: 0; }
  .actions { display: flex; justify-content: end; gap: var(--space-2); }
  section { display: grid; gap: var(--space-1); }
  section p { margin: 0; }
  mark { background: none; color: inherit; text-decoration-line: underline; text-decoration-color: var(--caution); text-decoration-thickness: 2px; text-underline-offset: 3px; }
</style>
