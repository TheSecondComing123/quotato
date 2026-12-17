import type { ID, Note, Question, Source } from '@quotato/core/model/types';
import { columns, listQuestions, listSources } from '@quotato/core/model/ydoc';
import { heading, kindOf, shortName } from '#lib/sourceRow.ts';
import type { ProjectSession } from '#lib/storage/project.svelte.ts';
import { strings } from '#lib/strings.ts';

// What the Notes screen reads from the project, once for each version of the document: the sources, the questions,
// and every column of the board as `column` would give it.
export type Board = {
  sources: Map<ID, Source>;
  questions: Question[];
  /** Question id to its notes in the student's order. A deleted source's notes are left out, as the sidebar counts them. */
  byQuestion: Map<ID, Note[]>;
  unsorted: Note[];
  /** Notes, each once, and the sources they come from. */
  total: number;
  from: number;
  /** Every note, once, by id. */
  notes: Map<ID, Note>;
};

export function boardOf(doc: ProjectSession['doc']): Board {
  const sources = new Map(listSources(doc).map((s) => [s.id, s]));
  const live = (n: Note) => sources.has(n.sourceId);
  const all = columns(doc);
  const byQuestion = new Map([...all.byQuestion].map(([q, notes]) => [q, notes.filter(live)]));
  const unsorted = all.unsorted.filter(live);
  const notes = new Map<ID, Note>();
  for (const list of [unsorted, ...byQuestion.values()]) for (const n of list) notes.set(n.id, n);
  const from = new Set([...notes.values()].map((n) => n.sourceId)).size;
  return { sources, questions: listQuestions(doc), byQuestion, unsorted, total: notes.size, from, notes };
}

export const sourcesOf = (notes: Note[]) => new Set(notes.map((n) => n.sourceId)).size;

// Filters on one question's notes (or one source's): the words searched, and what each facet allows.
export type Filters = { source: string[]; kind: string[]; thinking: string[] };
export const noFilters = (): Filters => ({ source: [], kind: [], thinking: [] });
export const hasThinking = (n: Note) => (n.thinking?.text ? 'written' : 'none');

const words = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean);
const haystack = (n: Note) =>
  `${n.evidence?.quote ?? ''} ${n.thinking?.text ?? ''} ${n.speaker?.name ?? ''}`.toLowerCase();

const facetOf = {
  source: (n: Note) => n.sourceId,
  kind: (n: Note, s: Map<ID, Source>) => s.get(n.sourceId)?.csl.type ?? '',
  thinking: hasThinking,
} satisfies Record<keyof Filters, (n: Note, s: Map<ID, Source>) => string>;

/** The notes that match the search and every facet but `skip`: what each of that facet's options would show. */
export function narrow(
  notes: Note[],
  sources: Map<ID, Source>,
  query: string,
  f: Filters,
  skip?: keyof Filters,
): Note[] {
  const w = words(query);
  const facets = (Object.keys(f) as (keyof Filters)[]).filter((k) => k !== skip && f[k].length);
  if (!w.length && !facets.length) return notes;
  return notes.filter(
    (n) =>
      facets.every((k) => f[k].includes(facetOf[k](n, sources))) &&
      (!w.length || w.every((x) => haystack(n).includes(x))),
  );
}

export function counts(notes: Note[], sources: Map<ID, Source>, key: keyof Filters): Map<string, number> {
  const out = new Map<string, number>();
  for (const n of notes) {
    const v = facetOf[key](n, sources);
    out.set(v, (out.get(v) ?? 0) + 1);
  }
  return out;
}

export type Sort = 'order' | 'page' | 'newest' | 'oldest';

const pageOf = (n: Note): number => {
  const l = Number.parseInt(n.evidence?.locator?.value ?? '', 10);
  if (!Number.isNaN(l)) return l;
  return n.evidence?.selectors.find((x) => x.type === 'PageSelector')?.page ?? Number.POSITIVE_INFINITY;
};

/** `order` is the student's own order, as given; the others sort a copy, keeping that order among equals. */
export function sorted(notes: Note[], sort: Sort): Note[] {
  if (sort === 'order') return notes;
  const key: Record<Exclude<Sort, 'order'>, (a: Note, b: Note) => number> = {
    page: (a, b) => pageOf(a) - pageOf(b),
    newest: (a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0),
    oldest: (a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0),
  };
  return [...notes].sort(key[sort]);
}

/** A run of cards under one header: a source (in a question's view) or a question (in a source's). */
export type NoteGroup = {
  key: string;
  label: string;
  notes: Note[];
  /** Whose notes: the source behind the header, or the question (null is Unsorted) the group's cards are filed under. */
  source?: Source | undefined;
  question?: Question | null | undefined;
};

/** One group a source, in the order of their short names, then of what they say. */
export function bySource(notes: Note[], sources: Map<ID, Source>, sort: Sort): NoteGroup[] {
  const groups = new Map<ID, Note[]>();
  for (const n of notes) {
    const g = groups.get(n.sourceId);
    if (g) g.push(n);
    else groups.set(n.sourceId, [n]);
  }
  return [...groups]
    .map(([id, ns]) => ({ id, ns, name: shortName(sources.get(id)) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map(({ id, ns, name }) => ({ key: id, label: name, source: sources.get(id), notes: sorted(ns, sort) }));
}

/** A source's notes, a group for each question they are filed under (Unsorted first), in the questions' order. */
export function byQuestion(notes: Note[], board: Board, sort: Sort): NoteGroup[] {
  const out: NoteGroup[] = [];
  const mine = new Set(notes.map((n) => n.id));
  const take = (list: Note[]) => list.filter((n) => mine.has(n.id));
  const loose = take(board.unsorted);
  if (loose.length) out.push({ key: 'unsorted', label: strings.unsorted, question: null, notes: sorted(loose, sort) });
  for (const q of board.questions) {
    const ns = take(board.byQuestion.get(q.id) ?? []);
    if (ns.length) out.push({ key: q.id, label: q.text, question: q, notes: sorted(ns, sort) });
  }
  return out;
}

/** A source with notes, a row of the by-source list. */
export type SourceRow = {
  source: Source;
  notes: number;
  /** The questions its notes are filed under, in the questions' order. */
  questions: Question[];
  title: string;
  /** "Du Bois 1903, Book" */
  caption: string;
};

export function sourceRows(board: Board): SourceRow[] {
  const per = new Map<ID, { n: number; q: Set<ID> }>();
  const of = (id: ID) => {
    const p = per.get(id) ?? { n: 0, q: new Set<ID>() };
    per.set(id, p);
    return p;
  };
  for (const n of board.notes.values()) of(n.sourceId).n++;
  for (const [q, ns] of board.byQuestion) for (const n of ns) of(n.sourceId).q.add(q);
  return [...per].flatMap(([id, p]) => {
    const source = board.sources.get(id);
    if (!source) return [];
    return [
      {
        source,
        notes: p.n,
        questions: board.questions.filter((q) => p.q.has(q.id)),
        title: heading(source),
        caption: [shortName(source), kindOf(source).label].join(', '),
      },
    ];
  });
}
