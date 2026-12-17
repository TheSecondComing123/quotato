import type { ID, Note, Question, Source } from '@quotato/core/model/types';
import {
  column,
  filedUnder,
  placeNote,
  readNote,
  setPrimaryQuestion,
  tombstone,
  unfileNote,
} from '@quotato/core/model/ydoc';
import { SvelteSet } from 'svelte/reactivity';
import type { ProjectSession } from '#lib/storage/project.svelte.ts';
import type { Board } from './board.ts';

// What the cards and the dock share: the selection, the drag, and the moves. `from` is the question a card is shown
// under (null is Unsorted); 'any' is a card taken from where it is shown to under one question alone.
export type From = ID | null | 'any';

export class Notes {
  readonly selected = new SvelteSet<ID>();
  /** Quotes shown whole, by note. */
  readonly whole = new SvelteSet<ID>();
  dragging = $state<{ ids: ID[]; from: From }>();
  /** How many more batches of a group the student has asked for. */
  opened = $state<Record<string, number>>({});
  /** What a ticked card moves from: the question shown, or 'any' where there is no one question. */
  bulk: From = 'any';
  private anchor: ID | undefined;
  private session: () => ProjectSession;
  private board: () => Board | undefined;

  constructor(session: () => ProjectSession, board: () => Board | undefined) {
    this.session = session;
    this.board = board;
  }

  get writer() {
    return this.session().mode === 'writer';
  }
  get sources(): Map<ID, Source> {
    return this.board()?.sources ?? new Map();
  }
  get questions(): Question[] {
    return this.board()?.questions ?? [];
  }
  get projectId() {
    return this.session().projectId;
  }
  get doc() {
    return this.session().doc;
  }

  /** The highlighter colour of the question a note is mainly filed under. */
  colour = (n: Note): number => this.questions.find((q) => q.id === n.primaryQuestionId)?.colour ?? 0;

  reset() {
    this.selected.clear();
    this.anchor = undefined;
    this.opened = {};
  }

  /** A card ticked or unticked; with Shift, every card in view between it and the last one ticked. */
  pick(id: ID, on: boolean, range: boolean) {
    const shown = [...document.querySelectorAll<HTMLElement>('article[data-note]')].map((c) => c.dataset.note as ID);
    const a = this.anchor ? shown.indexOf(this.anchor) : -1;
    const b = shown.indexOf(id);
    const ids = range && a >= 0 && b >= 0 ? shown.slice(Math.min(a, b), Math.max(a, b) + 1) : [id];
    for (const x of ids)
      if (on) this.selected.add(x);
      else this.selected.delete(x);
    this.anchor = id;
  }

  dragStart(e: DragEvent, n: Note, from: From) {
    const ids = this.selected.has(n.id) ? [...this.selected] : [n.id];
    e.dataTransfer?.setData('text/plain', n.evidence?.quote ?? n.thinking?.text ?? '');
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    this.dragging = { ids, from: ids.length > 1 ? this.bulk : from };
  }
  dragEnd() {
    this.dragging = undefined;
  }
  /** The dragged cards, or the ticked ones, filed under a question (null: Unsorted). */
  dropOn(to: ID | null) {
    const d = this.dragging;
    this.dragging = undefined;
    if (d) this.move(d.ids, d.from, to);
  }

  move(ids: ID[], from: From, to: ID | null) {
    this.session().write((doc) => {
      for (const id of ids) {
        if (from !== 'any') {
          placeNote(doc, id, from, to, Number.POSITIVE_INFINITY);
          continue;
        }
        const n = readNote(doc, id);
        if (!n) continue;
        const others = filedUnder(doc, n).filter((q) => q !== to);
        placeNote(doc, id, null, to, Number.POSITIVE_INFINITY);
        if (to) {
          for (const q of others) unfileNote(doc, id, q);
          setPrimaryQuestion(doc, id, to);
        }
      }
    });
    for (const id of ids) this.selected.delete(id);
  }

  /** Before the card `before`, or at the end, counted in the whole column: a deleted source's notes are hidden and still hold their places. */
  place(id: ID, question: ID | null, before: ID | undefined) {
    this.session().write((doc) => {
      const rest = column(doc, question).filter((n) => n.id !== id);
      placeNote(doc, id, question, question, before ? rest.findIndex((n) => n.id === before) : rest.length);
    });
  }

  remove(id: ID) {
    this.session().write((doc) => tombstone(doc, 'note', id));
    this.selected.delete(id);
  }
}
