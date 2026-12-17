<script lang="ts">
import { readingText } from '@quotato/core/cite/note';
import { type ID, type Note, parenthetical } from '@quotato/core/model/types';
import { readProject } from '@quotato/core/model/ydoc';
import ClipImage from '#lib/ClipImage.svelte';
import { copyNoteWithCitation } from '#lib/noteCopy.ts';
import { useSession } from '#lib/session.ts';
import { noteCite } from '#lib/sourceRow.ts';
import { strings } from '#lib/strings.ts';
import Button from '#lib/ui/Button.svelte';
import Menu from '#lib/ui/Menu.svelte';
import { cut } from './clamp.ts';
import type { Notes } from './ctx.svelte.ts';

// One note: the source's words, what you thought of them, where they are from, and its menu. It drags from anywhere
// on it, and ticks to be moved with others.
let {
  n,
  ctx,
  from,
  neighbours,
  onthinking,
  onreveal,
}: {
  n: Note;
  ctx: Notes;
  /** The question the card is shown under (null is Unsorted). */
  from: ID | null;
  /** The cards of its group in the order shown, when they can be moved up and down; else none. */
  neighbours?: { list: Note[]; at: number } | undefined;
  onthinking: (n: Note) => void;
  /** It moved down past the last card drawn: draw one more batch, so it stays in view. */
  onreveal?: (() => void) | undefined;
} = $props();
const session = useSession();
const picked = $derived(ctx.selected.has(n.id));
const whole = $derived(ctx.whole.has(n.id));
let quoteCut = $state(false);
let thoughtCut = $state(false);
const colour = $derived(ctx.colour(n));
const style = $derived(readProject(session.doc).style);
const here = (to: ID | null) => from === to;
const moves = $derived([undefined, ...ctx.questions].map((q) => ({ id: q?.id ?? null, q })));
const moveItems = (nobody: boolean) =>
  moves
    .filter((m) => !nobody || m.id)
    .map((m) => ({
      label: strings.moveTo(m.q ? `Q${m.q.colour}: ${m.q.text}` : strings.unsorted),
      disabled: !ctx.writer || here(m.id),
      onselect: () => ctx.move([n.id], from, m.id),
    }));
</script>

<article
  class={['q-ncard', picked && 'is-picked', ctx.dragging?.ids.includes(n.id) && 'is-dragging']}
  data-note={n.id}
  draggable={ctx.writer}
  ondragstart={(e) => ctx.dragStart(e, n, from)}
  ondragend={() => ctx.dragEnd()}
>
  {#if n.evidence?.clip}
    <ClipImage projectId={ctx.projectId} sha={n.evidence.clip.image.sha256} alt={strings.clipAlt(n.evidence.locator?.value ?? String(n.evidence.clip.page))} />
  {/if}
  {#if n.evidence}
    <blockquote class={['q-ncard__quote', !whole && 'is-clamped']} {@attach cut((c) => (quoteCut = c))}>
      “<span class={['q-hl', colour > 0 && `q-hl--q${colour}`]}>{readingText(n.evidence.quote)}</span>”
    </blockquote>
  {:else}
    <p class="q-ncard__kind">{strings.paraphrase}</p>
  {/if}
  {#if n.thinking?.text}
    <p class={['q-ncard__thought', !whole && 'is-clamped']} {@attach cut((c) => (thoughtCut = c))}>{n.thinking.text}</p>
  {/if}
  {#if quoteCut || thoughtCut || whole}
    <button type="button" class="q-ncard__more" aria-expanded={whole} onclick={() => (whole ? ctx.whole.delete(n.id) : ctx.whole.add(n.id))}>
      {whole ? strings.showLessText : strings.showMoreText}
    </button>
  {/if}
  <footer class="q-ncard__foot">
    {#if ctx.writer}
      <input
        type="checkbox"
        class="q-ncard__pick"
        checked={picked}
        aria-label={strings.selectNote}
        onclick={(e) => ctx.pick(n.id, e.currentTarget.checked, e.shiftKey)}
      />
    {/if}
    <span class="q-ncard__cite">{noteCite(n, ctx.sources.get(n.sourceId))}</span>
    {#if from === null && ctx.questions.length}
      <Menu label={strings.moveToLabel} align="end" lazy items={moveItems(true)}>
        {#snippet trigger(props)}
          <Button {...props} size="sm" icon="caret-down" disabled={!ctx.writer}>{strings.moveToLabel}</Button>
        {/snippet}
      </Menu>
    {/if}
    <Menu
      label={strings.noteActions}
      align="end"
      lazy
      items={[
        ...moveItems(false),
        ...(neighbours
          ? [
              'separator' as const,
              {
                label: strings.moveUp,
                disabled: !ctx.writer || neighbours.at === 0,
                onselect: () => ctx.place(n.id, from, neighbours.list[neighbours.at - 1]?.id),
              },
              {
                label: strings.moveDown,
                disabled: !ctx.writer || neighbours.at === neighbours.list.length - 1,
                onselect: () => {
                  ctx.place(n.id, from, neighbours.list[neighbours.at + 2]?.id);
                  onreveal?.();
                },
              },
            ]
          : []),
        'separator' as const,
        {
          label: n.thinking?.text ? strings.editThinking : strings.addThinking,
          disabled: !ctx.writer,
          onselect: () => onthinking(n),
        },
        // Chicago offers both notes on every copy; MLA and APA have one citation.
        ...(parenthetical(style) ? [undefined] : [true, false]).map((full) => ({
          label: full === undefined ? strings.copyWithCitation : full ? strings.copyFullNote : strings.copyShortNote,
          icon: 'copy' as const,
          disabled: !n.evidence,
          onselect: () => copyNoteWithCitation(session, n.id, full),
        })),
        {
          label: strings.deleteNote,
          icon: 'trash' as const,
          disabled: !ctx.writer,
          onselect: () => ctx.remove(n.id),
        },
      ]}
    >
      {#snippet trigger(props)}
        <Button {...props} size="sm" variant="ghost" icon="dots-three" label={strings.noteActions} />
      {/snippet}
    </Menu>
  </footer>
</article>
