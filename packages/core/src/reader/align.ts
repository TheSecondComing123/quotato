import type { Range } from './protocol.ts';

// The live → stored alignment map (design, Canonical page text): when the live text of a file no longer hashes to
// its stored text, a capture still lands on the stored words and a note still draws over the live ones.
export interface Alignment {
  toStored(page: number, r: Range): Range | null;
  toLive(page: number, r: Range): Range | null;
}

// Past this share of a page changed, the texts are too far apart to map safely (re-anchoring's fuzzy bound too).
export const MAX_EDITS = 0.15;
// Past this many edits on one page the search's memory (about edits² cells) grows too large to run in the tab.
export const EDIT_BUDGET = 2000;

// What two passages must share to be the same quote: the extractors differ in how words are spaced (a line break,
// two spaces), not where one word ends ("now here" is not "nowhere").
const words = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/\u00AD/g, '')
    .replace(/\s+/g, ' ')
    .trim();
// A passage's edge inside a word on one side must be inside one on the other ("safe" is not the end of "unsafe").
const letter = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);
const sameEdges = (a: string, s: number, e: number, b: string, s2: number, e2: number) =>
  letter(a[s - 1]) === letter(b[s2 - 1]) && letter(a[e]) === letter(b[e2]);

// Each page's live characters matched to stored ones by a shortest edit script (Myers), or null when a page differs
// by more than MAX_EDITS (or EDIT_BUDGET) or the page counts differ. A range maps only onto the same words: one
// across a changed word maps to null.
export function align(live: string[], stored: string[]): Alignment | null {
  if (live.length !== stored.length) return null;
  const maps = new Map<number, { toStored: Bounds; toLive: Bounds }>();
  for (let i = 0; i < live.length; i++) {
    const a = live[i] as string;
    const b = stored[i] as string;
    if (a === b) continue;
    const m = matches(a, b, Math.min(EDIT_BUDGET, Math.ceil(MAX_EDITS * Math.max(a.length, b.length))));
    if (!m) return null;
    const back = new Int32Array(b.length).fill(-1);
    m.forEach((j, k) => {
      if (j >= 0) back[j] = k;
    });
    maps.set(i + 1, { toStored: bounds(m, b.length), toLive: bounds(back, a.length) });
  }
  const via = (f: 'toStored' | 'toLive') => (page: number, r: Range) => {
    const b = maps.get(page)?.[f];
    if (!b) return r;
    const start = b.start[r.start] as number;
    const end = b.end[r.end] as number;
    const [from, to] = f === 'toStored' ? [live, stored] : [stored, live];
    const x = from[page - 1] as string;
    const y = to[page - 1] as string;
    const same =
      words(x.slice(r.start, r.end)) === words(y.slice(start, end)) && sameEdges(x, r.start, r.end, y, start, end);
    return start < end && same ? { start, end } : null;
  };
  return { toStored: via('toStored'), toLive: via('toLive') };
}

// A range's edges in the other text. An edge on a matched character goes to its match; one on a changed character
// takes the whole changed stretch on the other side ("ﬁ" is the stored "fi"), so a passage keeps every word it touches.
interface Bounds {
  start: Int32Array;
  end: Int32Array;
}

function bounds(matched: Int32Array, other: number): Bounds {
  const n = matched.length;
  const start = new Int32Array(n + 1);
  const end = new Int32Array(n + 1);
  let after = 0; // just past the last match so far
  for (let i = 0; i < n; i++) {
    const j = matched[i] as number;
    start[i] = j >= 0 ? j : after;
    if (j >= 0) after = j + 1;
  }
  start[n] = after;
  let next = other; // the next match from here on
  end[n] = other;
  for (let i = n - 1; i >= 0; i--) {
    const j = matched[i] as number;
    end[i + 1] = j >= 0 ? j + 1 : next;
    if (j >= 0) next = j;
  }
  end[0] = next;
  return { start, end };
}

// For each character of a, its match in b or -1; null past `max` edits. The common ends are matched first, so the
// search covers only the part that changed.
export function matches(a: string, b: string, max: number): Int32Array | null {
  const out = new Int32Array(a.length).fill(-1);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) out[head] = head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) {
    out[a.length - 1 - tail] = b.length - 1 - tail;
    tail++;
  }
  const x0 = head;
  const n = a.length - head - tail;
  const m = b.length - head - tail;
  const same = (x: number, y: number) => a[x0 + x] === b[x0 + y];
  // Myers' O(ND) search. Round d's furthest x on diagonals -d - 1 to d + 1 is kept for the walk back, about max²
  // cells in all.
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  for (let d = 0; d <= max; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && (v[off + k - 1] as number) < (v[off + k + 1] as number))
          ? (v[off + k + 1] as number)
          : (v[off + k - 1] as number) + 1;
      let y = x - k;
      while (x < n && y < m && same(x, y)) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        trace.push(v.slice(off - d - 1, off + d + 2));
        walkBack(trace, n, m, (i, j) => {
          out[x0 + i] = x0 + j;
        });
        return out;
      }
    }
    trace.push(v.slice(off - d - 1, off + d + 2));
  }
  return null;
}

// Round d - 1's band starts at diagonal -d, so diagonal k is at index k + d.
function walkBack(trace: Int32Array[], n: number, m: number, match: (i: number, j: number) => void) {
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d > 0; d--) {
    const prev = trace[d - 1] as Int32Array;
    const off = d;
    const k = x - y;
    const down = k === -d || (k !== d && (prev[off + k - 1] as number) < (prev[off + k + 1] as number));
    const pk = down ? k + 1 : k - 1;
    const px = prev[off + pk] as number;
    const py = px - pk;
    // The diagonal after this round's one edit is matched characters.
    const sx = down ? px : px + 1;
    const sy = down ? py + 1 : py;
    while (x > sx && y > sy) match(--x, --y);
    x = px;
    y = py;
  }
  while (x > 0 && y > 0) match(--x, --y);
}
