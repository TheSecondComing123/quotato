// Extractor v1b (decision 0004). Raw text: every text item's `str` (empty ones too), then `\n` when it has
// `hasEOL`; marked-content items (no `str`) are skipped. Canonical text: raw text in NFKC. The text layer
// shows raw `str` per item, so capture and drawing map between raw offsets (DOM) and canonical ones (stored).
export const EXTRACTOR = 1;

export interface TextItemLike {
  str?: string;
  hasEOL?: boolean;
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

// Canonical selection with surrounding whitespace trimmed; null when nothing but whitespace is left.
export function selection(p: CanonicalPage, rawStart: number, rawEnd: number) {
  let start = toCanon(p, rawStart, 'start');
  let end = toCanon(p, rawEnd, 'end');
  while (start < end && /\s/.test(p.text[start] as string)) start++;
  while (end > start && /\s/.test(p.text[end - 1] as string)) end--;
  if (start >= end) return null;
  return {
    start,
    end,
    exact: p.text.slice(start, end),
    prefix: p.text.slice(Math.max(0, start - CONTEXT), start),
    suffix: p.text.slice(end, end + CONTEXT),
  };
}
