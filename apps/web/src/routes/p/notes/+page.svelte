<script lang="ts">
import { readingText } from '@quotato/core/cite/note';
import { type SpeakerForm, speakerForm, speakerFromForm } from '@quotato/core/model/forms';
import { type ID, type Note, parenthetical, type Question, type Source } from '@quotato/core/model/types';
import {
  column,
  createNote,
  filedUnder,
  fileNote,
  listNotes,
  listQuestions,
  listSources,
  placeNote,
  readQuestion,
  setPrimaryQuestion,
  tombstone,
  unfileNote,
} from '@quotato/core/model/ydoc';
import ClipImage from '#lib/ClipImage.svelte';
import PageBar from '#lib/PageBar.svelte';
import SpeakerFields from '#lib/SpeakerFields.svelte';
import { useSession } from '#lib/session.ts';
import { heading, noteCite } from '#lib/sourceRow.ts';
import { sourceList } from '#lib/sources.svelte.ts';
import { strings } from '#lib/strings.ts';
import ThinkingSheet from '#lib/ThinkingSheet.svelte';
import Button from '#lib/ui/Button.svelte';
import Chip from '#lib/ui/Chip.svelte';
import Menu from '#lib/ui/Menu.svelte';
import Seg from '#lib/ui/Seg.svelte';
import Sheet from '#lib/ui/Sheet.svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';

// Notes (ui-plan.md, Notes): a board with Unsorted first, then a column per question, or a column per source.
// A card moves by drag or by its menu, which does the same with a click. ?q= is the column the sidebar picked.
const session = useSession();
const list = sourceList(() => session);
const writer = $derived(session.mode === 'writer');
const UNSORTED = 'unsorted';
const SHOWN = 6;

let group = $state<'question' | 'source'>('question');
let expanded = $state<string[]>([]);
let thinking = $state<Note>();

type Col = { key: string; question?: Question; source?: Source; notes: Note[] };
const board = $derived.by(() => {
  if (session.version < 0) return undefined;
  const doc = session.doc;
  const sources = new Map(listSources(doc).map((s) => [s.id, s]));
  // As the sidebar counts them: a deleted source's notes are left out.
  const live = (n: Note) => sources.has(n.sourceId);
  const cols: Col[] =
    group === 'question'
      ? [
          { key: UNSORTED, notes: column(doc, null).filter(live) },
          ...listQuestions(doc).map((q) => ({ key: q.id, question: q, notes: column(doc, q.id).filter(live) })),
        ]
      : [...sources.values()].map((s) => ({ key: s.id, source: s, notes: listNotes(doc, s.id) }));
  const all = listNotes(doc).filter(live);
  return { cols, sources, total: all.length, from: new Set(all.map((n) => n.sourceId)).size };
});
const questions = $derived(session.version >= 0 ? listQuestions(session.doc) : []);

// The column the sidebar picked comes into view, once for each pick; grouped by source, the board goes back to
// questions first.
let shownCol = '';
// By source shows no question, so the pick leaves the URL.
function regroup(to: typeof group) {
  group = to;
  if (to === 'question' || !page.url.searchParams.has('q')) return;
  const url = new URL(page.url.href);
  url.searchParams.delete('q');
  goto(url, { replace: true, reset: false });
}
$effect(() => {
  const q = page.url.searchParams.get('q');
  if (!q) shownCol = ''; // the pick is over, so the same one again is a new pick
  if (!q || !board || q === shownCol) return;
  if (group !== 'question') {
    group = 'question';
    return;
  }
  const el = document.querySelector(`[data-col="${CSS.escape(q)}"]`);
  if (!el) return;
  shownCol = q;
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
});

const cite = (n: Note) => noteCite(n, board?.sources.get(n.sourceId));

const tone = (n: Note) => {
  const c = n.primaryQuestionId && readQuestion(session.doc, n.primaryQuestionId)?.colour;
  return c && c <= 3 ? `q-hl--q${c}` : '';
};

const questionOf = (key: string) => (key === UNSORTED ? null : key);

// Into a question, or out of every question into Unsorted. On the board it leaves the column it came from; grouped
// by source there's none, so it ends up under that question alone.
function moveTo(n: Note, from: Col, to: ID | null) {
  session.write((doc) => {
    if (group === 'question') return placeNote(doc, n.id, questionOf(from.key), to, Number.POSITIVE_INFINITY);
    if (to) {
      fileNote(doc, n.id, to);
      setPrimaryQuestion(doc, n.id, to);
    }
    for (const q of filedUnder(doc, n)) if (q !== to) unfileNote(doc, n.id, q);
  });
}

const here = (n: Note, from: Col, to: ID | null) =>
  group === 'question'
    ? questionOf(from.key) === to
    : to
      ? filedUnder(session.doc, n).length === 1 && n.primaryQuestionId === to
      : !filedUnder(session.doc, n).length;

// Drag: the drop goes before the first card whose middle is below the pointer.
let dragging = $state<{ id: ID; from: string }>();
let drop = $state<{ col: string; index: number }>();
const canDrag = $derived(writer && group === 'question');

function over(e: DragEvent & { currentTarget: HTMLElement }, col: Col) {
  if (!dragging || !canDrag) return;
  e.preventDefault();
  const cards = [...e.currentTarget.querySelectorAll<HTMLElement>('article[data-note]')].filter(
    (c) => c.dataset.note !== dragging?.id,
  );
  const index = cards.filter((c) => {
    const r = c.getBoundingClientRect();
    return r.top + r.height / 2 < e.clientY;
  }).length;
  if (drop?.col !== col.key || drop.index !== index) drop = { col: col.key, index };
}

function dropped(e: DragEvent, col: Col) {
  e.preventDefault();
  const d = dragging;
  const at = drop;
  dragging = drop = undefined;
  if (!d || at?.col !== col.key) return;
  placeBefore(d.id, d.from, col, col.notes.filter((n) => n.id !== d.id)[at.index]?.id);
}

// Before the card `before`, or at the end, counted in the whole column: a deleted source's notes are hidden on the
// board and still hold their places. Drag and Move up and down all place this way.
function placeBefore(id: ID, from: string, to: Col, before: ID | undefined) {
  session.write((doc) => {
    const q = questionOf(to.key);
    const rest = column(doc, q).filter((n) => n.id !== id);
    placeNote(doc, id, questionOf(from), q, before ? rest.findIndex((n) => n.id === before) : rest.length);
  });
}

// New note: a typed quote with an optional page and who said it, or the student's own paraphrase; from a column,
// filed there.
let sheet = $state<{
  sourceId: ID;
  quote: string;
  page: string;
  speaker: SpeakerForm;
  thinking: string;
  question?: ID | undefined;
}>();
const newNote = (question?: ID) =>
  (sheet = {
    sourceId: [...(board?.sources.keys() ?? [])][0] ?? '',
    quote: '',
    page: '',
    speaker: speakerForm(undefined),
    thinking: '',
    question,
  });

function saveNote(e: SubmitEvent) {
  e.preventDefault();
  if (!sheet || !writer) return;
  const { sourceId, question } = sheet;
  const [quote, page, thinking] = [sheet.quote, sheet.page, sheet.thinking].map((v) => v.trim());
  if (!sourceId || (!quote && !thinking)) return;
  const speaker = quote ? speakerFromForm(sheet.speaker) : undefined;
  session.write((doc) => {
    const id = createNote(doc, {
      sourceId,
      ...(quote && {
        evidence: { quote, selectors: [], ...(page && { locator: { label: 'page' as const, value: page } }) },
      }),
      ...(speaker && { speaker }),
      ...(thinking && {
        thinking: { kind: quote ? ('idea' as const) : ('paraphrase' as const), text: thinking, blind: false },
      }),
    });
    if (question) fileNote(doc, id, question);
  });
  sheet = undefined;
}
</script>

<svelte:head><title>{strings.screenTitle(strings.notes)}</title></svelte:head>

<PageBar title={strings.notes}>
  <div class="actions">
    <Seg
      label={strings.groupBy}
      bind:value={() => group, regroup}
      options={[
        { value: 'question', label: strings.byQuestion },
        { value: 'source', label: strings.bySource },
      ]}
    />
    <Button variant="primary" icon="plus" disabled={!writer || !board?.sources.size} onclick={() => newNote()}>
      {strings.newNote}
    </Button>
  </div>
</PageBar>

{#if board}
  <p class="line">{strings.notesLine(board.total, board.from)}</p>
  <div class="cols">
    {#each board.cols as col (col.key)}
      {@const open = expanded.includes(col.key)}
      {@const shown = open ? col.notes : col.notes.slice(0, SHOWN)}
      {@const rest = shown.filter((n) => n.id !== dragging?.id)}
      <section
        class={['col', col.key === UNSORTED && 'col--unsorted', drop?.col === col.key && 'is-over']}
        data-col={col.key}
        aria-label={col.question
          ? `Q${col.question.colour}: ${col.question.text}`
          : col.source
            ? heading(col.source)
            : strings.unsorted}
        ondragover={(e) => over(e, col)}
        ondragleave={(e) => {
          if (drop?.col === col.key && !e.currentTarget.contains(e.relatedTarget as Node)) drop = undefined;
        }}
        ondrop={(e) => dropped(e, col)}
      >
        <header class="head">
          <div class="qline">
            {#if col.question}
              <Chip colour={col.question.colour}>Q{col.question.colour}</Chip>
            {:else if !col.source}
              <Chip>{strings.unsorted}</Chip>
            {/if}
            <span class="cap count">{strings.noteCount(col.notes.length)}</span>
          </div>
          {#if col.question}
            <h2>{col.question.text}</h2>
          {:else if col.source}
            <h2>{heading(col.source)}</h2>
          {:else if col.notes.length}
            <p class="cap">{strings.unsortedLine}</p>
          {/if}
        </header>

        <div class="body">
          {#each shown as n (n.id)}
            {@const at = rest.indexOf(n)}
            {@const i = col.notes.indexOf(n)}
            {#if drop?.col === col.key && at === drop.index}<div class="drop" aria-hidden="true"></div>{/if}
            <article
              class={['card', dragging?.id === n.id && 'is-dragging']}
              data-note={n.id}
              draggable={canDrag}
              ondragstart={(e) => {
                e.dataTransfer?.setData('text/plain', n.evidence?.quote ?? n.thinking?.text ?? '');
                if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
                dragging = { id: n.id, from: col.key };
              }}
              ondragend={() => (dragging = drop = undefined)}
            >
              {#if n.evidence?.clip}
                <ClipImage projectId={session.projectId} sha={n.evidence.clip.image.sha256} alt={strings.clipAlt(n.evidence.locator?.value ?? String(n.evidence.clip.page))} />
              {/if}
              {#if n.evidence}
                <blockquote>“<span class={['q-hl', tone(n)]}>{readingText(n.evidence.quote)}</span>”</blockquote>
              {:else}
                <span class="cap">{strings.paraphrase}</span>
              {/if}
              {#if n.thinking?.text}<p class="q-note__thought">{n.thinking.text}</p>{/if}
              <div class="foot">
                <span class="cap grow">{cite(n)}</span>
                <Menu
                  label={strings.noteActions}
                  align="end"
                  items={[
                    ...[undefined, ...questions].map((q) => ({
                      label: strings.moveTo(q ? `Q${q.colour}: ${q.text}` : strings.unsorted),
                      disabled: !writer || here(n, col, q?.id ?? null),
                      onselect: () => moveTo(n, col, q?.id ?? null),
                    })),
                    ...(group === 'question'
                      ? [
                          'separator' as const,
                          {
                            label: strings.moveUp,
                            disabled: !writer || i === 0,
                            onselect: () => placeBefore(n.id, col.key, col, col.notes[i - 1]?.id),
                          },
                          {
                            label: strings.moveDown,
                            disabled: !writer || i === col.notes.length - 1,
                            onselect: () => {
                              if (i === SHOWN - 1 && !open) expanded = [...expanded, col.key]; // still in view
                              placeBefore(n.id, col.key, col, col.notes[i + 2]?.id);
                            },
                          },
                        ]
                      : []),
                    'separator' as const,
                    {
                      label: n.thinking?.text ? strings.editThinking : strings.addThinking,
                      disabled: !writer,
                      onselect: () => (thinking = n),
                    },
                    // Chicago offers both notes on every copy (V6); MLA and APA have one citation.
                    ...(parenthetical(list.style) ? [undefined] : [true, false]).map((full) => ({
                      label: full === undefined ? strings.copyWithCitation : full ? strings.copyFullNote : strings.copyShortNote,
                      icon: 'copy' as const,
                      disabled: !n.evidence,
                      onselect: () =>
                        list.copyNote(n.sourceId, n.id, n.evidence?.quote ?? '', { full }),
                    })),
                    {
                      label: strings.deleteNote,
                      icon: 'trash' as const,
                      disabled: !writer,
                      onselect: () => session.write((doc) => tombstone(doc, 'note', n.id)),
                    },
                  ]}
                >
                  {#snippet trigger(props)}
                    <Button {...props} size="sm" variant="ghost" icon="dots-three" label={strings.noteActions} />
                  {/snippet}
                </Menu>
              </div>
            </article>
          {/each}
          {#if drop?.col === col.key && drop.index === rest.length}<div class="drop" aria-hidden="true"></div>{/if}

          {#if !col.notes.length && col.key === UNSORTED}
            <div class="empty">
              <p class="cap">{strings.unsortedEmpty}</p>
              <a class="q-btn q-btn--secondary q-btn--sm" href={`/p/sources/?id=${session.projectId}`}>{strings.openToRead}</a>
            </div>
          {:else if !col.notes.length && col.question}
            <p class="cap empty">{strings.questionEmpty}</p>
          {/if}

          {#if col.notes.length > SHOWN || col.question}
            <div class="colfoot">
              {#if col.notes.length > SHOWN}
                <Button
                  size="sm"
                  variant="ghost"
                  onclick={() => (expanded = open ? expanded.filter((k) => k !== col.key) : [...expanded, col.key])}
                >
                  {open ? strings.fewerNotes : strings.moreNotes(col.notes.length - SHOWN)}
                </Button>
              {/if}
              {#if col.question}
                {@const q = col.question}
                <Button size="sm" variant="ghost" icon="plus" disabled={!writer || !board.sources.size} onclick={() => newNote(q.id)}>
                  {strings.addANote}
                </Button>
              {/if}
            </div>
          {/if}
        </div>
      </section>
    {/each}
  </div>
{/if}

<Sheet bind:open={() => sheet !== undefined, (open) => !open && (sheet = undefined)} title={strings.newNote}>
  {#if sheet}
    {#if !writer}<p class="q-hint" role="status">{strings.sheetReadOnly}</p>{/if}
    <form class="q-form" onsubmit={saveNote}>
      <label
        >{strings.source}
        <select bind:value={sheet.sourceId} required>
          {#each board?.sources.values() ?? [] as s (s.id)}<option value={s.id}>{heading(s)}</option>{/each}
        </select>
      </label>
      <label>{strings.quote}<textarea rows="4" bind:value={sheet.quote}></textarea></label>
      <label>{strings.quotePage}<input inputmode="numeric" bind:value={sheet.page} /></label>
      {#if sheet.quote.trim()}<SpeakerFields bind:value={sheet.speaker} />{/if}
      <label>{strings.yourThinking}<textarea class="q-form__thinking" rows="3" bind:value={sheet.thinking}></textarea></label>
      <div class="q-form__actions">
        <Button variant="ghost" onclick={() => (sheet = undefined)}>{strings.cancel}</Button>
        <Button variant="primary" type="submit" disabled={!writer || (!sheet.quote.trim() && !sheet.thinking.trim())}>
          {strings.addNote}
        </Button>
      </div>
    </form>
  {/if}
</Sheet>
<ThinkingSheet {session} bind:note={thinking} />

<style>
  .actions { display: flex; align-items: center; gap: var(--space-3); }
  .line { margin: 0; font: var(--text-body); color: var(--ink-2); }
  .cols {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(260px, 1fr);
    /* Every column's header shares the first row, so the first cards line up. */
    grid-template-rows: auto auto;
    gap: var(--space-4);
    overflow-x: auto;
    padding-bottom: var(--space-4);
  }
  .col { display: grid; grid-row: span 2; grid-template-rows: subgrid; gap: var(--space-2); min-width: 0; min-height: 120px; padding: var(--space-3) var(--space-2) var(--space-2); border-radius: var(--radius-md); }
  .col--unsorted { background: var(--surface-sunken); }
  .head { display: grid; align-content: start; gap: var(--space-1); padding: 0 var(--space-3) var(--space-1); }
  .body { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
  .head h2 { margin: 0; font: var(--text-headline); color: var(--ink-1); text-wrap: balance; }
  .head p { margin: 0; }
  .qline { display: flex; align-items: center; gap: var(--space-2); }
  .count { margin-left: auto; }
  .card {
    display: grid;
    gap: var(--space-2);
    padding: var(--space-3);
    background: var(--surface-raised);
    border-radius: var(--radius-md);
    box-shadow: var(--ring);
  }
  .card[draggable="true"] { cursor: grab; }
  @media (forced-colors: active) { .card { outline: 1px solid CanvasText; outline-offset: -1px; } }
  .card.is-dragging { opacity: 0.4; }
  .card blockquote { margin: 0; font: var(--text-quote-compact); color: var(--ink-1); text-wrap: pretty; }
  .foot { display: flex; align-items: center; gap: var(--space-2); }
  .grow { flex: 1; min-width: 0; }
  .cap { font: var(--text-caption); color: var(--ink-2); }
  .drop { height: 56px; border-radius: var(--radius-md); box-shadow: inset 0 0 0 2px var(--focus); background: var(--control-hover); }
  .empty { display: grid; gap: var(--space-2); justify-items: start; margin: 0; padding: 0 var(--space-3); }
  .colfoot { display: flex; justify-content: space-between; gap: var(--space-2); padding-inline: var(--space-1); }
</style>
