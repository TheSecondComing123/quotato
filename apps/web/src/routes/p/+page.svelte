<script lang="ts">
import { MAX_QUESTIONS, type Question } from '@quotato/core/model/types';
import {
  bibliographyOptions,
  createQuestion,
  deleteQuestion,
  filedUnder,
  ladder,
  listNotes,
  listQuestions,
  readProject,
} from '@quotato/core/model/ydoc';
import { file } from '#lib/autosave.svelte.ts';
import { backing, backUpNow, clock, levelOf } from '#lib/BackupBadge.svelte';
import { fixItems, listedOf } from '#lib/fixes.ts';
import { handoff } from '#lib/handoff.svelte.ts';
import PageBar from '#lib/PageBar.svelte';
import QuestionHints from '#lib/QuestionHints.svelte';
import QuestionSheet from '#lib/QuestionSheet.svelte';
import { useSession } from '#lib/session.ts';
import { heading as sourceHeading } from '#lib/sourceRow.ts';
import { sourceList } from '#lib/sources.svelte.ts';
import { readBackup } from '#lib/storage/project.svelte.ts';
import { strings } from '#lib/strings.ts';
import ThesisSheet from '#lib/ThesisSheet.svelte';
import Button from '#lib/ui/Button.svelte';
import Chip from '#lib/ui/Chip.svelte';
import Field from '#lib/ui/Field.svelte';
import Icon from '#lib/ui/Icon.svelte';
import type { IconName } from '#lib/ui/icons.ts';
import Menu from '#lib/ui/Menu.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import { goto } from '$app/navigation';

// ui-plan.md, Project home: Next up, then the questions.
const session = useSession();
const list = sourceList(() => session);
const writer = $derived(session.mode === 'writer');
let adding = $state(false);
let renaming = $state(false);
let deleting = $state(false);
let picked: Question | undefined = $state();
let skipped = $state(false); // "Skip for now" holds until the project is opened again
let drafts = $state(['', '', '']);
let pasted = $state('');
let writingThesis = $state(false);
// The newest version is the working one (types.ts, LadderStep).
const thesis = $derived(session.version >= 0 ? ladder(session.doc).findLast((s) => s.kind === 'thesis') : undefined);

const href = (path: string, query = '') => `${path}?id=${session.projectId}${query}`;

// Notes whose source was deleted don't count, as in the sidebar.
const notes = $derived.by(() => {
  if (session.version < 0) return [];
  const live = new Set(list.sources.map((s) => s.id));
  return listNotes(session.doc).filter((n) => live.has(n.sourceId));
});
const questions = $derived.by(() => {
  if (session.version < 0) return [];
  const primary = new Set(list.sources.filter((s) => s.role === 'primary').map((s) => s.id));
  const filed = notes.map((n) => ({ on: filedUnder(session.doc, n), primary: primary.has(n.sourceId) }));
  return listQuestions(session.doc).map((q) => {
    const mine = filed.filter((f) => f.on.includes(q.id));
    return { ...q, count: mine.length, primary: mine.filter((f) => f.primary).length };
  });
});

const retry = () => backUpNow(session);
// Bibliography's Fix panel, but for entries that print nothing: finding those takes rendering the list.
const fixes = $derived.by(() => {
  if (session.version < 0 || session.mode === 'loading') return 0;
  const options = bibliographyOptions(readProject(session.doc));
  return fixItems(session.doc, list, { listed: listedOf(list.sources), options }).filter(
    (t) => t.findings.length || t.notes.length || t.annotation || t.role || t.stale.length,
  ).length;
});
type Next =
  | { kind: 'questions' }
  | { kind: 'first' }
  | ({ kind: 'item'; icon: IconName; text: string; action: string } & ({ href: string } | { run: () => void }));
// At most three, in the plan's order. A new project starts with its questions, then its first source.
const next = $derived.by((): Next[] => {
  if (session.version < 0 || session.mode === 'loading') return [];
  const out: Next[] = [];
  const sources = list.sources;
  const unsorted = notes.filter((n) => filedUnder(session.doc, n).length === 0).length;
  // A file is unread until a note is taken from it.
  const read = new Set(notes.flatMap((n) => (n.evidence?.blob ? [`${n.sourceId} ${n.evidence.blob}`] : [])));
  const unread = sources.flatMap((s) =>
    Object.keys(s.blobs)
      .filter((sha) => !read.has(`${s.id} ${sha}`))
      .map((sha) => ({ s, sha })),
  )[0];
  backing.busy; // the backup record is in localStorage: read again once a backup ends
  const backup = readBackup(session.projectId);
  file.state; // a kept file that stops updating is no backup
  const level = levelOf(session.projectId, clock.now);
  if (writer && !skipped && questions.length === 0) out.push({ kind: 'questions' });
  if (writer && !sources.length) out.push({ kind: 'first' });
  const bare = sources.filter((s) => !Object.keys(s.blobs).length).length;
  if (bare && !notes.length)
    out.push({
      kind: 'item',
      icon: 'file-x',
      text: strings.noFilesYet(bare),
      action: strings.openSources,
      href: href('/p/sources/'),
    });
  if (unsorted)
    out.push({
      kind: 'item',
      icon: 'tray',
      text: strings.unsortedToFile(unsorted),
      action: strings.fileNotes,
      href: href('/p/notes/', '&q=unsorted'),
    });
  if (fixes)
    out.push({
      kind: 'item',
      icon: 'info',
      text: strings.needFix(fixes),
      action: strings.checkIt,
      href: href('/p/bibliography/'),
    });
  if (unread)
    out.push({
      kind: 'item',
      icon: 'file-pdf',
      text: strings.unread(sourceHeading(unread.s)),
      action: strings.read,
      href: href('/p/read/', `&source=${unread.s.id}&file=${unread.sha}`),
    });
  if (writer && level !== 'backed-up')
    out.push({
      kind: 'item',
      icon: 'hard-drives',
      text: backup
        ? strings.notBackedUpSince(new Date(backup.at).toLocaleDateString([], { month: 'short', day: 'numeric' }))
        : strings.onlyHere,
      action: strings.backUpNow,
      run: retry,
    });
  return out.slice(0, 3);
});

function saveQuestions(e: SubmitEvent) {
  e.preventDefault();
  const words = drafts.map((d) => d.trim()).filter(Boolean);
  if (!words.length) return;
  session.write((doc) => {
    for (const w of words) createQuestion(doc, w);
  });
  drafts = ['', '', ''];
}

// The Sources screen reads what was pasted, as if it had been pasted there: an identifier is looked up, a
// written citation goes to review.
// Sources takes the paste when it mounts; a navigation that didn't land leaves none for a later visit.
async function addFirst(text: string, html?: string) {
  if (!text.trim()) return;
  handoff.paste = { projectId: session.projectId, text, ...(html && { html }) };
  try {
    await goto(href('/p/sources/'));
  } finally {
    delete handoff.paste;
  }
}
const pickedCount = $derived(questions.find((q) => q.id === picked?.id)?.count ?? 0);

let heading: HTMLElement | undefined = $state();
</script>

<PageBar />

{#if session.version >= 0 && session.mode !== 'loading'}
  <section class="section" aria-labelledby="next-up">
    <h2 id="next-up" class="heading lead">{strings.nextUp}</h2>
    <div class="q-card next">
      {#each next as n (n.kind === 'item' ? n.text : n.kind)}
        {#if n.kind === 'questions'}
          <form class="q-next q-next--form" onsubmit={saveQuestions}>
            <span class="q-next__icon"><Icon name="pencil-simple" /></span>
            <div class="q-next__text">
              <span>{strings.writeQuestions}</span><small>{strings.questionsWhy}</small>
              <div class="drafts">
                {#each drafts as _, i}
                  <div>
                    <Field label="{strings.question} {i + 1}" hideLabel placeholder={strings.questionExamples[i]} bind:value={drafts[i]} />
                    <QuestionHints text={drafts[i] ?? ''} />
                  </div>
                {/each}
              </div>
              <div class="acts">
                <Button variant="primary" type="submit" disabled={!drafts.some((d) => d.trim())}>{strings.saveQuestions}</Button>
                <Button variant="ghost" onclick={() => (skipped = true)}>{strings.skipForNow}</Button>
              </div>
            </div>
          </form>
        {:else if n.kind === 'first'}
          <form
            class="q-next q-next--form"
            onsubmit={(e) => {
              e.preventDefault();
              addFirst(pasted);
            }}
          >
            <span class="q-next__icon"><Icon name="books" /></span>
            <div class="q-next__text">
              <span>{strings.addFirstSource}</span>
              <Field
                label={strings.pasteHere}
                hideLabel
                icon="magnifying-glass"
                placeholder={strings.pasteHere}
                bind:value={pasted}
                onpaste={(e: ClipboardEvent) => {
                  const text = e.clipboardData?.getData('text/plain');
                  if (!text) return;
                  e.preventDefault();
                  addFirst(text, e.clipboardData?.getData('text/html') || undefined);
                }}
              />
            </div>
          </form>
        {:else}
          <div class="q-next">
            <span class="q-next__icon"><Icon name={n.icon} /></span>
            <p class="q-next__text">{n.text}</p>
            {#if 'href' in n}
              <a class="q-btn q-btn--secondary q-btn--sm" href={n.href}>{n.action}</a>
            {:else}
              <Button size="sm" disabled={backing.busy} onclick={n.run}>{backing.busy
                  ? strings.checkingBackup
                  : n.run === retry && backing.failed && backing.project === session.projectId
                    ? strings.tryAgain
                    : n.action}</Button>
            {/if}
          </div>
        {/if}
      {:else}
        <p class="q-next"><span class="q-next__text">{strings.caughtUp}</span></p>
      {/each}
    </div>
  </section>
{/if}

<section class="section" aria-labelledby="questions">
  <h2 id="questions" class="heading" tabindex="-1" bind:this={heading}>{strings.questions}</h2>
  {#if questions.length}
    <ul class="q-list">
      {#each questions as q (q.id)}
        <li class="q-row">
          <Chip colour={q.colour}>Q{q.colour}</Chip>
          <div class="q-row__main">
            <div class="q-row__title">{q.text}</div>
            <div class="q-row__meta">
              {strings.noteCount(q.count)}{q.primary ? ` · ${strings.fromPrimary(q.primary)}` : ''}
            </div>
          </div>
          <a class="q-btn q-btn--ghost q-btn--sm" href={href('/p/notes/', `&q=${q.id}`)}>{strings.openNotes}</a>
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
      <Button variant="secondary" icon="plus" disabled={!writer} onclick={() => (adding = true)}>{strings.addQuestion}</Button>
    </div>
  {:else}
    <p class="empty">{strings.maxQuestions(MAX_QUESTIONS)}</p>
  {/if}
</section>

<section class="section" aria-labelledby="thesis">
  <h2 id="thesis" class="heading">{strings.thesis}</h2>
  {#if thesis}
    <div class="q-card thesis">
      <p class="claim">{thesis.claim}</p>
      {#if thesis.reasons.length}<ul>{#each thesis.reasons as r}<li>{r}</li>{/each}</ul>{/if}
      {#if thesis.significance}<p class="significance">{thesis.significance}</p>{/if}
      <div><Button size="sm" disabled={!writer} onclick={() => (writingThesis = true)}>{strings.edit}</Button></div>
    </div>
  {:else}
    <p class="empty">{strings.thesisWhy}</p>
    <div>
      <Button variant="secondary" icon="pencil-simple" disabled={!writer} onclick={() => (writingThesis = true)}>{strings.writeThesis}</Button>
    </div>
  {/if}
</section>

<ThesisSheet {session} bind:open={writingThesis} {thesis} />
<QuestionSheet {session} bind:open={adding} fallback={heading} />
<QuestionSheet {session} bind:open={renaming} question={picked} />
<Sheet bind:open={deleting} title={`${strings.deleteQuestion}?`} fallback={heading}>
  <div class="q-form">
    <p class="why">“{picked?.text}”. {strings.deleteQuestionWhy(pickedCount)}</p>
    <div class="q-form__actions">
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
  </div>
</Sheet>

<style>
  /* One width for the column, so the cards and the question rows end on one edge. */
  .section { display: grid; gap: var(--space-3); max-width: calc(var(--measure) + 2 * var(--space-3)); }
  .section + .section { margin-top: var(--space-6); }
  .next { padding: 0; }
  .q-next--form { align-items: start; }
  /* Centres the first line on the icon. */
  .q-next--form .q-next__text { padding-top: calc((var(--control-h) - 1lh) / 2); }
  .q-row > :global(.q-chip) { align-self: start; }
  .drafts { display: grid; gap: var(--space-2); margin-top: var(--space-3); }
  .acts { display: flex; gap: var(--space-2); margin-top: var(--space-3); }
  /* Next up is what the screen is for, so it leads; the other sections step down one size. */
  .heading { margin: 0; font: var(--text-heading); }
  .lead { font: var(--text-title); letter-spacing: var(--tracking-title); }
  .empty { margin: 0; color: var(--ink-2); max-width: var(--measure); }
  .thesis { display: grid; gap: var(--space-2); }
  .thesis p, .thesis ul { margin: 0; }
  .thesis ul { padding-left: var(--space-4); color: var(--ink-1); }
  .claim { font: var(--text-note); color: var(--ink-1); text-wrap: pretty; }
  .significance { font: var(--text-body); color: var(--ink-2); text-wrap: pretty; }
  .why { margin: 0; color: var(--ink-2); }
</style>
