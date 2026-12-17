<script lang="ts">
import { MAX_QUESTIONS, type Question } from '@quotato/core/model/types';
import {
  bibliographyOptions,
  createQuestion,
  deleteQuestion,
  ladder,
  listNotes,
  listQuestions,
  readProject,
} from '@quotato/core/model/ydoc';
import { fixItems, listedOf } from '#lib/fixes.ts';
import { handoff } from '#lib/handoff.svelte.ts';
import PageBar from '#lib/PageBar.svelte';
import QuestionHints from '#lib/QuestionHints.svelte';
import QuestionSheet from '#lib/QuestionSheet.svelte';
import { downloadCopy } from '#lib/StorageBadge.svelte';
import { tierOf } from '#lib/scale.ts';
import { useSession } from '#lib/session.ts';
import { heading as sourceHeading } from '#lib/sourceRow.ts';
import { sourceList } from '#lib/sources.svelte.ts';
import { strings } from '#lib/strings.ts';
import ThesisSheet from '#lib/ThesisSheet.svelte';
import Button from '#lib/ui/Button.svelte';
import Chip from '#lib/ui/Chip.svelte';
import Field from '#lib/ui/Field.svelte';
import Icon from '#lib/ui/Icon.svelte';
import type { IconName } from '#lib/ui/icons.ts';
import Menu from '#lib/ui/Menu.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import Summary from '#lib/ui/Summary.svelte';
import { tooltip } from '#lib/ui/tooltip.ts';
import { goto } from '$app/navigation';

// ui-plan.md, Project home: Next up, then the questions and the thesis, and the size of the project beside them.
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

// Everything the screen counts, in one pass over the notes per version of the document. Notes whose source was deleted
// don't count, as in the sidebar. A note is under the questions that are live, which are the ones listed.
const model = $derived.by(() => {
  const empty = {
    notes: 0,
    unsorted: 0,
    unread: undefined,
    questions: [] as (Question & { count: number; primary: number })[],
  };
  if (session.version < 0 || session.mode === 'loading') return empty;
  const live = new Set(list.sources.map((s) => s.id));
  const primary = new Set(list.sources.filter((s) => s.role === 'primary').map((s) => s.id));
  const qs = listQuestions(session.doc);
  const asked = new Set(qs.map((q) => q.id));
  const count = new Map(qs.map((q) => [q.id, { count: 0, primary: 0 }]));
  const read = new Set<string>();
  let notes = 0;
  let unsorted = 0;
  for (const n of listNotes(session.doc)) {
    if (!live.has(n.sourceId)) continue;
    notes++;
    if (n.evidence?.blob) read.add(`${n.sourceId} ${n.evidence.blob}`); // a file is unread until a note is taken from it
    const on = Object.keys(n.questions).filter((id) => asked.has(id));
    if (!on.length) unsorted++;
    for (const id of on) {
      const c = count.get(id);
      if (!c) continue;
      c.count++;
      if (primary.has(n.sourceId)) c.primary++;
    }
  }
  const unread = list.sources.flatMap((s) =>
    Object.keys(s.blobs)
      .filter((sha) => !read.has(`${s.id} ${sha}`))
      .map((sha) => ({ s, sha })),
  )[0];
  return {
    notes,
    unsorted,
    unread,
    questions: qs.map((q) => ({ ...q, ...(count.get(q.id) ?? { count: 0, primary: 0 }) })),
  };
});
const questions = $derived(model.questions);

// The sources whose citation needs something, each counted once (what Bibliography's Fix panel lists, less the entries that
// print nothing, which only it renders). Worked out only when something asks.
const fixes = $derived.by(() => {
  if (session.version < 0 || session.mode === 'loading') return 0;
  const options = bibliographyOptions(readProject(session.doc));
  return fixItems(session.doc, list, { listed: listedOf(list.sources), options }).length;
});
const bare = $derived(list.sources.filter((s) => !Object.keys(s.blobs).length).length);

type Next =
  | { kind: 'questions' }
  | { kind: 'first' }
  | { kind: 'item'; icon: IconName; text: string; action: string; href: string };
// At most three, in the plan's order. A new project starts with its questions, then its first source.
const next = $derived.by((): Next[] => {
  if (session.version < 0 || session.mode === 'loading') return [];
  const out: Next[] = [];
  const sources = list.sources;
  const { unsorted, unread } = model;
  if (writer && !skipped && questions.length === 0) out.push({ kind: 'questions' });
  if (writer && !sources.length) out.push({ kind: 'first' });
  if (bare && !model.notes)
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
  if (out.length < 3 && fixes)
    out.push({
      kind: 'item',
      icon: 'info',
      text: strings.needFix(fixes),
      action: strings.checkIt,
      href: href('/p/bibliography/'),
    });
  if (out.length < 3 && unread)
    out.push({
      kind: 'item',
      icon: 'file-pdf',
      text: strings.unread(sourceHeading(unread.s)),
      action: strings.read,
      href: href('/p/read/', `&source=${unread.s.id}&file=${unread.sha}`),
    });
  return out.slice(0, 3);
});

// A small project is one column; past a dozen sources or notes the size of it gets its own column (scale.ts).
const split = $derived(tierOf(Math.max(list.sources.length, model.notes)) !== 'tiny');
const started = $derived(!!thesis || questions.length > 0 || list.sources.length > 0 || model.notes > 0);
// Whichever the student has to act on first is higher: the thesis leads once every question has notes under it.
const thesisFirst = $derived(!!thesis && questions.length > 0 && questions.every((q) => q.count > 0));
const most = $derived(Math.max(1, ...questions.map((q) => q.count)));

const needs = $derived([
  { key: 'file-notes', text: strings.needsNotesFiled(model.unsorted), count: model.unsorted, icon: 'tray' as const },
  { key: 'fix', text: strings.needsCitationFix(fixes), count: fixes, icon: 'info' as const },
  { key: 'file', text: strings.needsFile(bare), count: bare, icon: 'file-x' as const },
]);
const needHref = (key: string) =>
  ({
    'file-notes': href('/p/notes/', '&q=unsorted'),
    fix: href('/p/bibliography/', '&need=fix'),
    file: href('/p/sources/', '&need=file'),
  })[key];
const figure = $derived(
  model.notes
    ? ({ total: model.notes, noun: ['note', 'notes'] } as const)
    : ({ total: list.sources.length, noun: ['source', 'sources'] } as const),
);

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

// The thesis shows four lines of its claim, and the rest (its reasons and what it matters for) when asked.
let showAll = $state(false);
let claim: HTMLElement | undefined = $state();
let cut = $state(false);
$effect(() => {
  thesis?.claim;
  const el = claim;
  if (!el || showAll) return;
  const measure = () => (cut = el.scrollHeight > el.clientHeight + 1);
  measure();
  const watch = new ResizeObserver(measure);
  watch.observe(el);
  return () => watch.disconnect();
});
const more = $derived(cut || showAll || !!thesis?.reasons.length || !!thesis?.significance);
</script>

<svelte:head><title>{strings.screenTitle(strings.home)}</title></svelte:head>

{#snippet nextUp()}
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
            <a class="q-btn q-btn--secondary q-btn--sm" href={n.href}>{n.action}</a>
          </div>
        {/if}
      {:else}
        <p class="q-next"><span class="q-next__text">{strings.caughtUp}</span></p>
      {/each}
    </div>
  </section>
{/snippet}

{#snippet questionList()}
  <section class="section" aria-labelledby="questions">
    <div class="head">
      <h2 id="questions" class="heading" tabindex="-1" bind:this={heading}>{strings.questions}</h2>
      {#if questions.length}<span class="n">{questions.length}</span>{/if}
      <div class="head__end">
        {#if questions.length < MAX_QUESTIONS}
          <Button variant={questions.length ? 'ghost' : 'secondary'} size="sm" icon="plus" disabled={!writer} onclick={() => (adding = true)}>{strings.addQuestion}</Button>
        {:else}
          <span class="q-caption">{strings.maxQuestions(MAX_QUESTIONS)}</span>
        {/if}
      </div>
    </div>
    {#if questions.length}
      <ul class="qlist">
        {#each questions as q (q.id)}
          <li class="qrow">
            <a
              class="qrow__open"
              href={href('/p/notes/', `&q=${q.id}`)}
              aria-label="Q{q.colour}: {q.text}, {strings.questionMeta(q.count, q.primary)}"
              {@attach tooltip(`${q.text} (${strings.questionMeta(q.count, q.primary)})`)}
            >
              <Chip colour={q.colour}>Q{q.colour}</Chip>
              <span class="qrow__text">{q.text}</span>
              <span class={['qrow__n', !q.count && 'qrow__n--none']}>{q.count ? strings.noteCount(q.count) : strings.noNotesYetShort}</span>
              {#if split}
                <span class="qrow__bar" aria-hidden="true"><span style:--share={q.count / most} style:--tone="var(--q{q.colour}-ink)"></span></span>
              {/if}
            </a>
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
  </section>
{/snippet}

{#snippet thesisBlock()}
  <section class="section thesis" aria-labelledby="thesis">
    <div class="head">
      <h2 id="thesis" class="heading">{strings.thesis}</h2>
      {#if thesis}
        <div class="head__end">
          <Button variant="ghost" size="sm" icon="pencil-simple" disabled={!writer} onclick={() => (writingThesis = true)}>{strings.edit}</Button>
        </div>
      {/if}
    </div>
    {#if thesis}
      <div class="body">
        <p class={['claim', !showAll && 'claim--cut']} bind:this={claim}>{thesis.claim}</p>
        {#if showAll}
          {#if thesis.reasons.length}<ul>{#each thesis.reasons as r}<li>{r}</li>{/each}</ul>{/if}
          {#if thesis.significance}<p class="significance">{thesis.significance}</p>{/if}
        {/if}
        {#if more}
          <div><Button variant="ghost" size="sm" flush aria-expanded={showAll} onclick={() => (showAll = !showAll)}>{showAll ? strings.showLessText : strings.showMoreText}</Button></div>
        {/if}
      </div>
    {:else}
      <p class="empty">{strings.thesisWhy}</p>
      <div>
        <Button variant="secondary" icon="pencil-simple" disabled={!writer} onclick={() => (writingThesis = true)}>{strings.writeThesis}</Button>
      </div>
    {/if}
  </section>
{/snippet}

<PageBar />

{#if session.version >= 0 && session.mode !== 'loading'}
  <div class={['q-split', !split && 'q-split--solo', 'home', !split && 'home--solo']}>
    <div class="home__main">
      {@render nextUp()}
      {#if thesisFirst}
        {@render thesisBlock()}
        {@render questionList()}
      {:else}
        {@render questionList()}
        {#if started}{@render thesisBlock()}{/if}
      {/if}
    </div>

    {#if split}
      <aside class="home__side" aria-label={strings.homeSummary}>
        <Summary
          total={figure.total}
          noun={figure.noun}
          {needs}
          onneed={(key) => goto(needHref(key) ?? '')}
        />
        <nav class="sheets" aria-label={strings.sheetsLabel}>
          <a class="srow" href={href('/p/bibliography/')}><Icon name="book-bookmark" />{strings.bibliography}</a>
          <a class="srow" href={href('/p/print/')}><Icon name="printer" />{strings.print}</a>
          {#if writer}
            <button class="srow" type="button" onclick={() => downloadCopy(session)}><Icon name="download-simple" />{strings.downloadCopy}</button>
          {/if}
        </nav>
      </aside>
    {/if}
  </div>
{/if}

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
  /* A small project is one column at a readable width; a larger one gets its summary beside it. */
  .home--solo { max-width: calc(var(--measure) + 2 * var(--space-3)); }
  .home__main { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--gap-group); min-width: 0; align-content: start; }
  .home__side {
    position: sticky; top: calc(var(--bar-h) + var(--space-6)); display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-6); align-content: start; min-width: 0;
    padding-left: var(--space-6); border-left: 1px solid var(--separator);
  }
  /* Under the split's breakpoint the summary is a section below, not a column. */
  @media (max-width: 1000px) {
    .home__side { position: static; padding: var(--space-6) 0 0; border-left: 0; border-top: 1px solid var(--separator); }
  }
  .section { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); }
  .next { padding: 0; }
  .q-next--form { align-items: start; }
  /* Centres the first line on the icon. */
  .q-next--form .q-next__text { padding-top: calc((var(--control-h) - 1lh) / 2); }
  .drafts { display: grid; gap: var(--space-2); margin-top: var(--space-3); }
  .acts { display: flex; gap: var(--space-2); margin-top: var(--space-3); }
  /* Next up is what the screen is for, so it leads; the other sections step down one size. */
  .heading { margin: 0; font: var(--text-heading); }
  .lead { font: var(--text-title); letter-spacing: var(--tracking-title); }
  .head { display: flex; align-items: center; gap: var(--space-2); min-height: var(--control-h-sm); }
  .head__end { margin-inline-start: auto; display: flex; align-items: center; gap: var(--space-2); }
  .head__end :global(.q-btn--ghost) { margin-inline-end: calc(-1 * var(--space-2)); }
  .n { font: var(--text-locator); color: var(--ink-3); }
  .empty { margin: 0; color: var(--ink-2); max-width: var(--measure); }

  /* A question is one line: its number, its words, how many notes it has. The words are in full on hover and in Notes. */
  .qlist { list-style: none; margin: 0 calc(-1 * var(--space-2)); padding: 0; }
  .qrow { display: flex; align-items: center; gap: var(--space-1); padding-right: var(--space-1); border-radius: var(--radius-sm); }
  .qrow:hover, .qrow:focus-within { background: var(--row-hover); }
  .qrow__open {
    flex: 1; min-width: 0; display: flex; align-items: center; gap: var(--space-3);
    min-height: var(--row-h); padding: 0 var(--space-2); border-radius: var(--radius-sm); color: var(--ink-1); text-decoration: none;
  }
  .qrow__open :global(.q-chip) { flex: none; }
  .qrow__text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: var(--text-body); }
  .qrow__n { flex: none; width: 80px; text-align: end; font: var(--text-locator); color: var(--ink-2); }
  .qrow__n--none { color: var(--ink-3); }
  .qrow__bar { flex: none; width: 48px; height: 4px; border-radius: var(--radius-xs); background: var(--control); overflow: hidden; }
  .qrow__bar > span { display: block; height: 100%; width: calc(var(--share) * 100%); background: var(--tone); }

  .thesis .body { display: grid; gap: var(--space-2); max-width: var(--measure); }
  .thesis p, .thesis ul { margin: 0; }
  .thesis ul { padding-left: var(--space-4); color: var(--ink-1); }
  .claim { font: var(--text-note); color: var(--ink-1); text-wrap: pretty; }
  .claim--cut { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; line-clamp: 4; overflow: hidden; }
  .significance { font: var(--text-body); color: var(--ink-2); text-wrap: pretty; }

  /* The needs are what to do next, so they read down the column, one a line. */
  .home__side :global(.q-summary__needs) { flex-direction: column; align-items: start; gap: 0; }
  .sheets { display: grid; gap: 2px; margin-inline: calc(-1 * var(--space-2)); }
  .srow {
    all: unset; box-sizing: border-box; display: flex; align-items: center; gap: var(--space-2);
    height: var(--control-h); padding: 0 var(--space-2); border-radius: var(--radius-sm);
    font: var(--text-small); color: var(--ink-1); cursor: pointer;
  }
  .srow :global(.q-icon) { color: var(--ink-2); }
  .srow:hover { background: var(--row-hover); }
  .srow:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
  .why { margin: 0; color: var(--ink-2); }
</style>
