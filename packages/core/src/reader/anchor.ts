import search from 'approx-string-match';
import type { Selector } from '../model/types';
import { CONTEXT } from './canonical';
import type { Range } from './protocol';

// A note's place in the text it was captured from (its selectors).
export interface Anchor {
  page: number;
  ranges: Range[];
  exact: string; // the ranges' text joined by line ends
  prefix: string;
  suffix: string;
}

// `position`: the stored offsets still hold the words. `exact` and `fuzzy` found them elsewhere.
export type Placement = { how: 'position' | 'exact' | 'fuzzy'; page: number; ranges: Range[] };

const EDITS = 0.15;

export function anchorOf(selectors: Selector[]): Anchor | undefined {
  const page = selectors.find((x) => x.type === 'PageSelector');
  const quote = selectors.find((x) => x.type === 'TextQuoteSelector');
  const ranges = selectors.flatMap((x) => (x.type === 'TextPositionSelector' ? [{ start: x.start, end: x.end }] : []));
  if (page?.type !== 'PageSelector' || quote?.type !== 'TextQuoteSelector' || !ranges.length) return undefined;
  return { page: page.page, ranges, exact: quote.exact, prefix: quote.prefix, suffix: quote.suffix };
}

// A placement's selectors in the text read now, as capture would write them there.
export function selectorsAt(pages: string[], p: Placement, extractor: number): Selector[] {
  const t = pages[p.page - 1] ?? '';
  const first = p.ranges[0] as Range;
  const last = p.ranges.at(-1) as Range;
  return [
    { type: 'PageSelector', page: p.page, extractor },
    ...p.ranges.map((r) => ({ type: 'TextPositionSelector' as const, ...r })),
    {
      type: 'TextQuoteSelector',
      exact: p.ranges.map((r) => t.slice(r.start, r.end)).join('\n'),
      prefix: t.slice(Math.max(0, first.start - CONTEXT), first.start),
      suffix: t.slice(last.end, last.end + CONTEXT),
    },
  ];
}

// Design, Re-anchor: when the text a note was captured from isn't the text read now (a new extractor, a
// replaced file), the stored position first; then the stored page, exactly and then with at most 15% of
// the words edited; then ±1 and ±2 pages, exactly and then fuzzily, all four compared together; then the
// rest of the document, exactly. The design searches the whole document exactly before any fuzzy
// match; the stored page comes first here, since an extractor change keeps the pages and a near-exact
// passage there beats the same words elsewhere. Ties go to fewer edits, then the occurrence whose
// surroundings match the stored prefix and suffix, then the nearest page and offset. `null`: the passage
// can't be found, and the note keeps its quote.
export function reanchor(pages: string[], a: Anchor): Placement | null {
  const stored = pages[a.page - 1];
  if (stored !== undefined && a.ranges.map((r) => stored.slice(r.start, r.end)).join('\n') === a.exact)
    return { how: 'position', page: a.page, ranges: a.ranges };
  let cursor = 0;
  const pieces = a.ranges.map((r) => {
    const text = a.exact.slice(cursor, cursor + r.end - r.start);
    cursor += r.end - r.start + 1;
    return { text, start: r.start };
  });
  const [head, ...rest] = pieces;
  if (!head || pieces.some((p) => !p.text)) return null;
  const all = pages.map((_, i) => i + 1);
  const near = all.filter((n) => n !== a.page && Math.abs(n - a.page) <= 2);
  const far = all.filter((n) => Math.abs(n - a.page) > 2);
  const ctx = { prefix: a.prefix, suffix: rest.length ? '' : a.suffix };
  const distance = (page: number, h: Range) =>
    Math.abs(page - a.page) * 1e5 + Math.min(Math.abs(h.start - head.start), 99_999);
  // ponytail: no fuzzy search past ±2 pages. Over a whole long file it takes seconds, and a short quote
  // finds look-alikes ("1.52 eV" as "1.53 eV"); an extractor change keeps the pages.
  for (const [tier, exact] of [
    [[a.page], true],
    [[a.page], false],
    [near, true],
    [near, false],
    [far, true],
  ] as const) {
    const first = best(pages, tier, exact, head.text, ctx, distance);
    if (!first) continue;
    const placed = following(pages[first.page - 1] ?? '', first, head.start, rest, a.suffix);
    // A first range whose continuation isn't on its page: the next tier may hold the whole passage.
    if (!placed) continue;
    return { how: first.how === 'fuzzy' || placed.fuzzy ? 'fuzzy' : 'exact', page: first.page, ranges: placed.list };
  }
  return null;
}

// A passage across a column break: the later ranges on the first one's page, each where the first range's
// move puts it, searched in widening windows: a few characters either side, then the gap between the
// ranges changed by 15% and a line, then the page. The fuzzy search returns only its fewest-edit hits, so
// a window keeps an exact copy elsewhere from hiding the edited range in its place. Never over a range
// already placed.
function following(
  t: string,
  first: Found,
  headStart: number,
  rest: { text: string; start: number }[],
  suffix: string,
) {
  const shift = first.range.start - headStart;
  const list = [first.range];
  let fuzzy = false;
  for (const [i, p] of rest.entries()) {
    const want = p.start + shift;
    const ctx = { prefix: '', suffix: i === rest.length - 1 ? suffix : '' };
    let found: Found | null = null;
    for (const slack of [
      4 + Math.ceil(p.text.length * EDITS),
      32 + Math.ceil(Math.abs(p.start - headStart) * EDITS),
      t.length,
    ]) {
      const lo = Math.max(0, want - slack);
      const window = [t.slice(lo, want + p.text.length + slack)];
      const taken = list.map((r) => ({ start: r.start - lo, end: r.end - lo }));
      for (const exact of [true, false]) {
        found = best(window, [1], exact, p.text, ctx, (_, h) => Math.abs(h.start + lo - want), taken);
        if (found) {
          found.range = { start: found.range.start + lo, end: found.range.end + lo };
          break;
        }
      }
      if (found) break;
    }
    if (!found) return null;
    list.push(found.range);
    if (found.how === 'fuzzy') fuzzy = true;
  }
  return { list, fuzzy };
}

type Found = { how: 'exact' | 'fuzzy'; page: number; range: Range; errors: number; distance: number };

// The best hit on any of `pages`: fewest edits, then the most stored context around it, then the least
// distance. A hit overlapping a range already placed doesn't count.
function best(
  pages: readonly string[],
  on: readonly number[],
  exact: boolean,
  text: string,
  ctx: { prefix: string; suffix: string },
  distance: (page: number, h: Range) => number,
  taken: Range[] = [],
): Found | null {
  let out: (Found & { score: number }) | null = null;
  for (const page of on) {
    const t = pages[page - 1] ?? '';
    const hits = exact ? occurrences(t, text) : search(t, text, Math.floor(text.length * EDITS));
    for (const h of hits) {
      if (taken.some((r) => h.start < r.end && r.start < h.end)) continue;
      const errors = 'errors' in h ? (h.errors as number) : 0;
      const d = distance(page, h);
      const score = -errors * 1e12 + context(t, h, ctx) * 1e9 - d;
      if (!out || score > out.score)
        out = {
          how: exact ? 'exact' : 'fuzzy',
          page,
          range: { start: h.start, end: h.end },
          errors,
          distance: d,
          score,
        };
    }
  }
  return out;
}

function occurrences(t: string, text: string): Range[] {
  const out: Range[] = [];
  for (let i = t.indexOf(text); i >= 0; i = t.indexOf(text, i + 1)) out.push({ start: i, end: i + text.length });
  return out;
}

// How many characters of the stored prefix and suffix agree with the text around a hit.
function context(t: string, h: Range, ctx: { prefix: string; suffix: string }) {
  let n = 0;
  while (n < ctx.prefix.length && t[h.start - 1 - n] === ctx.prefix[ctx.prefix.length - 1 - n]) n++;
  let m = 0;
  while (m < ctx.suffix.length && t[h.end + m] === ctx.suffix[m]) m++;
  return n + m;
}
