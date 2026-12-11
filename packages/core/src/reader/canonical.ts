// Extractor v1b (decision 0004). Raw text: every text item's `str` (empty ones too), then `\n` when it has
// `hasEOL`; marked-content items (no `str`) are skipped. Canonical text: raw text in NFKC. The text layer
// shows raw `str` per item, so capture and drawing map between raw offsets (DOM) and canonical ones (stored).
export const EXTRACTOR = 1;

export interface TextItemLike {
  str?: string;
  hasEOL?: boolean;
  transform?: number[]; // PDF.js: [a, b, c, d, x, y], y up
  width?: number;
}

export interface CanonicalPage {
  text: string; // canonical
  raw: string;
  base: number[]; // raw offset of each text item, in text-layer `textDivs` order
  // Cluster boundaries: a base character and its combining marks, normalized on their own.
  rawStarts: number[];
  canonStarts: number[];
}

// `null` when per-cluster NFKC differs from whole-page NFKC (e.g. Hangul jamo composing across clusters):
// no exact map, so capture is off for that page.
export function canonicalPage(items: TextItemLike[]): CanonicalPage | null {
  const base: number[] = [];
  let raw = '';
  for (const it of items) {
    if (it.str === undefined) continue;
    base.push(raw.length);
    raw += it.str + (it.hasEOL ? '\n' : '');
  }
  const rawStarts: number[] = [];
  const canonStarts: number[] = [];
  let text = '';
  for (const m of raw.matchAll(/\P{M}\p{M}*|\p{M}+/gsu)) {
    rawStarts.push(m.index);
    canonStarts.push(text.length);
    text += m[0].normalize('NFKC');
  }
  if (text !== raw.normalize('NFKC')) return null;
  rawStarts.push(raw.length);
  canonStarts.push(text.length);
  return { text, raw, base, rawStarts, canonStarts };
}

// Last index i with xs[i] <= v.
function floor(xs: number[], v: number) {
  let lo = 0;
  let hi = xs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((xs[mid] as number) <= v) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

// An offset inside a cluster snaps outward: a start to the cluster's start, an end to its end, so a
// selection never splits a character from its marks or a ligature from its expansion.
function convert(from: number[], to: number[], v: number, side: 'start' | 'end') {
  const i = floor(from, v);
  if (from[i] === v || side === 'start') return to[i] as number;
  return to[i + 1] as number;
}

export const toCanon = (p: CanonicalPage, raw: number, side: 'start' | 'end') =>
  convert(p.rawStarts, p.canonStarts, raw, side);
export const toRaw = (p: CanonicalPage, canon: number, side: 'start' | 'end') =>
  convert(p.canonStarts, p.rawStarts, canon, side);

// The text item a raw offset falls in (its `textDivs` index) and the offset inside its `str`.
export function itemAt(p: CanonicalPage, raw: number): { k: number; offset: number } {
  const k = floor(p.base, raw);
  return { k, offset: raw - (p.base[k] ?? 0) };
}

export const CONTEXT = 32;

// Reading order (VD8), as positions of the items in `base`. PDF.js keeps content-stream order, which can
// interleave two columns line by line. A gutter is a band of x in the middle of the text that almost no
// item crosses: within each band between full-width lines (a title, a caption), the left column reads
// before the right one, each in content order. No gutter: content order.
// One column's lines nearly all cross the middle, so a gutter allows a quarter of the lines to cross it (a
// first page's title and abstract do). Lines, not items: a line is often split into several items.
// ponytail: two columns at most; a three-column page, or a table, reads column by column or in content order.
export function readingOrder(items: TextItemLike[]): number[] {
  const all = items.filter((it) => it.str !== undefined);
  const flat = (it: TextItemLike) => {
    const t = it.transform;
    return !!t && Math.abs(t[1] as number) < 1e-6 && Math.abs(t[2] as number) < 1e-6 && (t[0] as number) > 0;
  };
  const boxes = all.map((it) => ({
    x: it.transform?.[4] ?? 0,
    y: it.transform?.[5] ?? 0,
    w: flat(it) && it.str?.trim() ? (it.width ?? 0) : 0,
  }));
  const text = boxes.filter((b) => b.w > 0);
  const identity = all.map((_, i) => i);
  if (text.length < 6) return identity;
  const lo = Math.min(...text.map((b) => b.x));
  const span = Math.max(...text.map((b) => b.x + b.w)) - lo;
  const cover = new Array<number>(Math.ceil(span) + 1).fill(0);
  for (const b of text)
    for (let i = Math.floor(b.x - lo); i < Math.ceil(b.x + b.w - lo); i++) cover[i] = (cover[i] ?? 0) + 1;
  // The widest run of least-crossed x in the middle 40% of the text.
  const from = Math.floor(span * 0.3);
  const to = Math.ceil(span * 0.7);
  const least = Math.min(...cover.slice(from, to));
  let gutter: [number, number] | undefined;
  for (let i = from, start = -1; i <= to; i++) {
    if (i < to && cover[i] === least) start = start < 0 ? i : start;
    else if (start >= 0) {
      if (!gutter || i - start > gutter[1] - gutter[0]) gutter = [start, i];
      start = -1;
    }
  }
  if (!gutter || gutter[1] - gutter[0] < 6) return identity;
  const g = lo + (gutter[0] + gutter[1]) / 2;
  const left = text.filter((b) => b.x + b.w <= g).length;
  const right = text.filter((b) => b.x >= g).length;
  const across = [...new Set(text.filter((b) => b.x < g && b.x + b.w > g).map((b) => b.y))];
  const lines = new Set(text.map((b) => b.y)).size;
  if (left < text.length * 0.2 || right < text.length * 0.2 || across.length > lines * 0.25) return identity;
  // An item with no width (a space, a line end) goes with the item before it.
  let prev = { band: 0, col: 0 };
  const keys = boxes.map((b) => {
    if (b.w === 0 && prev) return prev;
    const above = across.filter((y) => y > b.y + 0.5).length;
    prev = b.x < g && b.x + b.w > g ? { band: above + 0.5, col: 0 } : { band: above, col: b.x < g ? 0 : 1 };
    return prev;
  });
  return identity.sort(
    (i, j) => (keys[i]?.band ?? 0) - (keys[j]?.band ?? 0) || (keys[i]?.col ?? 0) - (keys[j]?.col ?? 0) || i - j,
  );
}

// A canonical range with surrounding whitespace trimmed; null when nothing but whitespace is left.
function trimmed(p: CanonicalPage, rawStart: number, rawEnd: number) {
  let start = toCanon(p, rawStart, 'start');
  let end = toCanon(p, rawEnd, 'end');
  while (start < end && /\s/.test(p.text[start] as string)) start++;
  while (end > start && /\s/.test(p.text[end - 1] as string)) end--;
  return start < end ? { start, end } : null;
}

// A point in the text: the item it's in, and its raw offset. The item comes with it, not from the offset:
// an item's end and the next item's start share an offset when no line end sits between them.
export interface Point {
  k: number;
  raw: number;
}

// The selection between two points, taken in reading order rather than content order: the items between
// them in `order`, each run of them that are neighbours in content order one canonical range. The quote is
// the ranges' text joined by line ends.
export function selection(p: CanonicalPage, a: Point, b: Point, order?: number[]) {
  const ord = order ?? p.base.map((_, i) => i);
  const pos: number[] = [];
  ord.forEach((k, i) => {
    pos[k] = i;
  });
  const forward = a.k === b.k ? a.raw <= b.raw : (pos[a.k] as number) < (pos[b.k] as number);
  const [{ k: ks, raw: s }, { k: ke, raw: e }] = forward ? [a, b] : [b, a];
  const raw: [number, number][] = [];
  for (let i = pos[ks] as number; i <= (pos[ke] as number); i++) {
    const k = ord[i] as number;
    const from = k === ks ? s : (p.base[k] as number);
    const to = k === ke ? e : (p.base[k + 1] ?? p.raw.length);
    const last = raw.at(-1);
    if (last && last[1] === from) last[1] = to;
    else raw.push([from, to]);
  }
  const ranges = raw.flatMap(([x, y]) => trimmed(p, x, y) ?? []);
  const first = ranges[0];
  const end = ranges.at(-1);
  if (!first || !end) return null;
  return {
    ranges,
    exact: ranges.map((r) => p.text.slice(r.start, r.end)).join('\n'),
    prefix: p.text.slice(Math.max(0, first.start - CONTEXT), first.start),
    suffix: p.text.slice(end.end, end.end + CONTEXT),
  };
}
