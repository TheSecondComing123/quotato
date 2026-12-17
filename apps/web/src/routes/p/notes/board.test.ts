import {
  createNote,
  createQuestion,
  createSource,
  fileNote,
  listNotes,
  placeNote,
  tombstone,
} from '@quotato/core/model/ydoc';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { boardOf, byQuestion, bySource, counts, narrow, noFilters, sorted, sourceRows } from './board.ts';

const hale = {
  type: 'book',
  title: 'Black Reformers',
  author: [{ family: 'Hale' }],
  issued: { 'date-parts': [[2019]] },
};
const abel = { type: 'webpage', title: 'A page', author: [{ family: 'Abel' }], issued: { 'date-parts': [[2001]] } };

// Two sources, five notes: a is filed under q1 and q2, b under q2, c and d are Unsorted, and e belongs to a deleted source.
function project() {
  const doc = new Y.Doc();
  const h = createSource(doc, { csl: hale });
  const a = createSource(doc, { csl: abel });
  const gone = createSource(doc, { csl: abel });
  const q1 = createQuestion(doc, 'Why?');
  const q2 = createQuestion(doc, 'How?');
  const quote = (exact: string, page: string) => ({
    quote: exact,
    selectors: [],
    locator: { label: 'page' as const, value: page },
  });
  const na = createNote(doc, { sourceId: h, evidence: quote('Reformers argued', '30') });
  const nb = createNote(doc, {
    sourceId: a,
    evidence: quote('Marchers sang', '4'),
    thinking: { kind: 'idea', text: 'mine', blind: false },
  });
  const nc = createNote(doc, { sourceId: h, evidence: quote('Courts ruled', '9') });
  const nd = createNote(doc, { sourceId: a, evidence: quote('Papers printed', '12') });
  const ne = createNote(doc, { sourceId: gone, evidence: quote('Lost', '1') });
  fileNote(doc, na, q1);
  fileNote(doc, na, q2);
  fileNote(doc, nb, q2);
  tombstone(doc, 'source', gone);
  return { doc, h, a, q1, q2, na, nb, nc, nd, ne };
}

describe('boardOf', () => {
  it('counts each live note once, and leaves a deleted source out', () => {
    const p = project();
    const b = boardOf(p.doc);
    expect(b.total).toBe(4);
    expect(b.from).toBe(2);
    expect(b.unsorted.map((n) => n.id).sort()).toEqual([p.nc, p.nd].sort());
    expect(
      b.byQuestion
        .get(p.q2)
        ?.map((n) => n.id)
        .sort(),
    ).toEqual([p.na, p.nb].sort());
    expect(b.notes.has(p.ne)).toBe(false);
    expect(listNotes(p.doc).length).toBe(5);
  });
});

describe('narrow and counts', () => {
  const p = project();
  const b = boardOf(p.doc);
  const all = [...b.notes.values()];

  it('keeps everything with no words and no facets', () => {
    expect(narrow(all, b.sources, '', noFilters())).toBe(all);
  });
  it('needs every word, in the quote or the thinking', () => {
    expect(narrow(all, b.sources, 'courts', noFilters()).map((n) => n.id)).toEqual([p.nc]);
    expect(narrow(all, b.sources, 'marchers mine', noFilters()).map((n) => n.id)).toEqual([p.nb]);
    expect(narrow(all, b.sources, 'courts mine', noFilters())).toEqual([]);
  });
  it('filters by source and by whether thinking is written', () => {
    expect(narrow(all, b.sources, '', { ...noFilters(), source: [p.a] })).toHaveLength(2);
    expect(narrow(all, b.sources, '', { ...noFilters(), thinking: ['written'] }).map((n) => n.id)).toEqual([p.nb]);
  });
  it('counts each option as if the others still applied, but not its own facet', () => {
    const f = { ...noFilters(), source: [p.a], thinking: ['written'] };
    const bySourceCount = counts(narrow(all, b.sources, '', f, 'source'), b.sources, 'source');
    expect(Object.fromEntries(bySourceCount)).toEqual({ [p.a]: 1 });
    const kinds = counts(narrow(all, b.sources, '', f, 'thinking'), b.sources, 'thinking');
    expect(Object.fromEntries(kinds)).toEqual({ written: 1, none: 1 });
  });
});

describe('sorted', () => {
  it('leaves the student order alone, and sorts a copy by page', () => {
    const p = project();
    const b = boardOf(p.doc);
    const list = [...b.notes.values()];
    expect(sorted(list, 'order')).toBe(list);
    const pages = sorted(list, 'page').map((n) => n.evidence?.locator?.value);
    expect(pages).toEqual(['4', '9', '12', '30']);
    expect(list.map((n) => n.evidence?.locator?.value)).not.toEqual(pages);
  });
});

describe('bySource', () => {
  it('makes a group a source, in the order of their short names', () => {
    const p = project();
    const b = boardOf(p.doc);
    const groups = bySource([...b.notes.values()], b.sources, 'page');
    expect(groups.map((g) => g.label)).toEqual(['Abel 2001', 'Hale 2019']);
    expect(groups[1]?.notes.map((n) => n.evidence?.locator?.value)).toEqual(['9', '30']);
  });
});

describe('byQuestion', () => {
  it('puts Unsorted first, then each question that holds a note, in the questions order', () => {
    const p = project();
    const b = boardOf(p.doc);
    const groups = byQuestion(b.byQuestion.get(p.q2) ?? [], b, 'order');
    // a note filed under two questions is in both groups
    expect(groups.map((g) => g.key)).toEqual([p.q1, p.q2]);
    const hs = [...b.notes.values()].filter((n) => n.sourceId === p.h);
    expect(byQuestion(hs, b, 'order').map((g) => g.key)).toEqual(['unsorted', p.q1, p.q2]);
  });
});

describe('sourceRows', () => {
  it('lists each source that has notes, with its count and the questions it is under', () => {
    const p = project();
    const rows = sourceRows(boardOf(p.doc));
    const h = rows.find((r) => r.source.id === p.h);
    expect(h?.notes).toBe(2);
    expect(h?.questions.map((q) => q.id)).toEqual([p.q1, p.q2]);
    expect(h?.caption).toBe('Hale 2019, Book');
    expect(rows).toHaveLength(2);
  });
});

describe('a note kept in its place', () => {
  it('shows the student order of a column', () => {
    const p = project();
    placeNote(p.doc, p.nb, p.q2, p.q2, 0);
    expect(
      boardOf(p.doc)
        .byQuestion.get(p.q2)
        ?.map((n) => n.id),
    ).toEqual([p.nb, p.na]);
  });
});
