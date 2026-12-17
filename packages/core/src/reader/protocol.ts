import { CLIP_SCALE, pngSize } from './clip';

// Messages over the reader's MessageChannel (R7, decision 0005). The reader runs PDF.js on untrusted files,
// so everything it sends is checked here before the app uses it.

// One tone a question colour slot (1 to 8), plus the neutral one for notes under no question (ui/Chip.svelte).
export type Tone = 'q1' | 'q2' | 'q3' | 'q4' | 'q5' | 'q6' | 'q7' | 'q8' | 'unsorted';

export interface Highlight {
  id: string;
  tone: Tone;
  page: number; // 1-based physical page
  start: number; // canonical offsets
  end: number;
  active?: boolean; // the one whose card is open: a thicker underline
}

export type ToReader =
  | { type: 'init'; worker: ArrayBuffer }
  | { type: 'asset'; id: number; ok: true; data: ArrayBuffer }
  | { type: 'asset'; id: number; ok: false; error: string }
  | { type: 'open'; pdf: ArrayBuffer }
  | { type: 'capture' } // re-send the current selection: one made before the page text was checked was dropped
  | { type: 'draw'; highlights: Highlight[] }
  | { type: 'focus' } // back to the reader after a capture, the selection collapsed to its end
  | { type: 'goto'; page: number; id?: string } // with an id, that highlight scrolled into view and flashed once
  | { type: 'zoom'; scale: number }
  // Pages follow the app's theme (UI plan, Dark pages); `white` keeps every page white.
  | { type: 'look'; dark: boolean; white: boolean }
  // Clipping on: a drag over a page crops that region (V9). The reader leaves clipping after one crop or when told off.
  | { type: 'clip'; on: boolean }
  | { type: 'password'; password: string }; // for a locked file, after the reader asked

export interface Rect {
  x: number; // CSS pixels in the frame's viewport
  y: number;
  w: number;
  h: number;
}

// Keys forwarded from the frame, which has focus while reading: Enter takes the selection, 1 to 8 pick a
// pen, Escape goes back to asking. Nothing else.
export const READER_KEYS = ['Enter', '1', '2', '3', '4', '5', '6', '7', '8', 'Escape'] as const;
export type ReaderKey = (typeof READER_KEYS)[number];

export type AssetKind = 'cMapUrl' | 'standardFontDataUrl' | 'wasmUrl';

export type FromReader =
  | { type: 'ready' }
  | { type: 'asset-req'; id: number; kind: AssetKind; filename: string }
  // `missing`: the fonts' character maps, or a page's text, didn't load, so the text can't be trusted for capture.
  | { type: 'pages'; pages: string[]; missing: 'fonts' | 'text' | null; labels: string[] | null } // labels: PDF.js page labels
  // In reading order; more than one range when the passage crosses a column break the content order interleaves.
  // `rect` bounds the selected text and `point` is where the mouse let go, both in the frame's viewport, so
  // the app places its menu without reaching into the frame. A keyboard selection has no point: Enter takes it.
  // A mouse selection is sent once the button is up.
  | {
      type: 'selection';
      page: number;
      ranges: Range[];
      exact: string;
      prefix: string;
      suffix: string;
      rect: Rect;
      point?: { x: number; y: number };
      word: boolean; // a double-clicked single word: often a lookup, so no menu
    }
  | { type: 'selection-clear' } // collapsed, scrolled away or a new mousedown
  | { type: 'view'; page: number } // the page at the middle of the view, when it changes
  | { type: 'scale'; scale: number } // the first page fitted to the frame's width on open, at most the default
  | { type: 'hl-click'; id: string }
  | { type: 'key'; key: ReaderKey }
  | { type: 'password'; wrong: boolean } // the file is locked; `wrong`: the last password didn't open it
  | { type: 'unreadable' } // damaged, or not really a PDF
  // A selection that ran past its page's end was stopped there; one longer than MAX_QUOTE wasn't sent. `clip`: a
  // drag that couldn't be cropped (too large at CLIP_SCALE, or the page wouldn't draw).
  | { type: 'notice'; kind: 'clamped' | 'long' | 'clip'; page: number }
  // A crop of the dragged region, drawn at CLIP_SCALE pixels a PDF unit. `rect` is [left, top, right, bottom] in
  // PDF units from the page's top left, as the page shows (its rotation applied).
  | { type: 'clipped'; page: number; rect: [number, number, number, number]; png: ArrayBuffer }
  | { type: 'error'; message: string };

export interface Range {
  start: number; // canonical offsets
  end: number;
}

export const MAX_QUOTE = 5000;
const MAX_RANGES = 500;
export const MAX_PAGES = 10_000;
const MAX_PAGE_TEXT = 1_000_000;
const MAX_MESSAGE = 2000;
const SAFE_NAME = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const MAX_ID = 100;
const MAX_COORD = 1_000_000;
const num = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const rect = (v: unknown): v is Rect =>
  isObj(v) &&
  num(v.x, -MAX_COORD, MAX_COORD) &&
  num(v.y, -MAX_COORD, MAX_COORD) &&
  num(v.w, 0, MAX_COORD) &&
  num(v.h, 0, MAX_COORD);
const point = (v: unknown): v is { x: number; y: number } =>
  isObj(v) && num(v.x, -MAX_COORD, MAX_COORD) && num(v.y, -MAX_COORD, MAX_COORD);

const int = (v: unknown, min: number, max: number): v is number =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

// Shape and range checks only. A selection must also match stored page text: see `checkSelection`.
export function parseFromReader(m: unknown): FromReader | null {
  if (!isObj(m)) return null;
  switch (m.type) {
    case 'ready':
      return { type: 'ready' };
    case 'asset-req':
      return int(m.id, 1, Number.MAX_SAFE_INTEGER) &&
        (m.kind === 'cMapUrl' || m.kind === 'standardFontDataUrl' || m.kind === 'wasmUrl') &&
        str(m.filename, 200) &&
        SAFE_NAME.test(m.filename)
        ? { type: 'asset-req', id: m.id, kind: m.kind, filename: m.filename }
        : null;
    case 'pages':
      return Array.isArray(m.pages) &&
        m.pages.length >= 1 &&
        m.pages.length <= MAX_PAGES &&
        m.pages.every((p) => str(p, MAX_PAGE_TEXT)) &&
        (m.missing === null || m.missing === 'fonts' || m.missing === 'text')
        ? {
            type: 'pages',
            pages: m.pages as string[],
            missing: m.missing,
            // Optional: labels that don't fit are dropped, never the page text with them.
            labels:
              Array.isArray(m.labels) && m.labels.length === m.pages.length && m.labels.every((l) => str(l, 100))
                ? (m.labels as string[])
                : null,
          }
        : null;
    case 'selection':
      return int(m.page, 1, MAX_PAGES) &&
        Array.isArray(m.ranges) &&
        m.ranges.length >= 1 &&
        m.ranges.length <= MAX_RANGES &&
        m.ranges.every(
          (r) => isObj(r) && int(r.start, 0, MAX_PAGE_TEXT) && int(r.end, 1, MAX_PAGE_TEXT) && r.start < r.end,
        ) &&
        str(m.exact, MAX_QUOTE) &&
        str(m.prefix, 32) &&
        str(m.suffix, 32) &&
        rect(m.rect) &&
        (m.point === undefined || point(m.point)) &&
        typeof m.word === 'boolean'
        ? {
            type: 'selection',
            page: m.page,
            ranges: (m.ranges as Range[]).map(({ start, end }) => ({ start, end })),
            exact: m.exact,
            prefix: m.prefix,
            suffix: m.suffix,
            rect: { x: m.rect.x, y: m.rect.y, w: m.rect.w, h: m.rect.h },
            ...(m.point !== undefined && { point: { x: m.point.x, y: m.point.y } }),
            word: m.word,
          }
        : null;
    case 'selection-clear':
      return { type: 'selection-clear' };
    case 'view':
      return int(m.page, 1, MAX_PAGES) ? { type: 'view', page: m.page } : null;
    case 'scale':
      return num(m.scale, 0.1, 10) ? { type: 'scale', scale: m.scale } : null;
    case 'hl-click':
      return str(m.id, MAX_ID) && m.id ? { type: 'hl-click', id: m.id } : null;
    case 'key':
      return (READER_KEYS as readonly unknown[]).includes(m.key) ? { type: 'key', key: m.key as ReaderKey } : null;
    case 'password':
      return typeof m.wrong === 'boolean' ? { type: 'password', wrong: m.wrong } : null;
    case 'unreadable':
      return { type: 'unreadable' };
    case 'clipped': {
      const r = m.rect;
      if (!int(m.page, 1, MAX_PAGES) || !Array.isArray(r) || r.length !== 4 || !r.every((v) => num(v, 0, MAX_COORD)))
        return null;
      const [left, top, right, bottom] = r as [number, number, number, number];
      if (right <= left || bottom <= top || !(m.png instanceof ArrayBuffer)) return null;
      const size = pngSize(new Uint8Array(m.png));
      // The picture is the size of the region at the stated resolution, give or take a rounded pixel.
      return size &&
        Math.abs(size.width - (right - left) * CLIP_SCALE) <= 1 &&
        Math.abs(size.height - (bottom - top) * CLIP_SCALE) <= 1
        ? { type: 'clipped', page: m.page, rect: [left, top, right, bottom], png: m.png }
        : null;
    }
    case 'notice':
      return (m.kind === 'clamped' || m.kind === 'long' || m.kind === 'clip') && int(m.page, 1, MAX_PAGES)
        ? { type: 'notice', kind: m.kind, page: m.page }
        : null;
    case 'error':
      return str(m.message, MAX_MESSAGE) ? { type: 'error', message: m.message } : null;
    default:
      return null;
  }
}

// The quote and its context must be exactly the stored canonical text at those offsets (R7): each range's
// text, joined by line ends, and the context around the first and last.
export function checkSelection(s: Extract<FromReader, { type: 'selection' }>, pages: string[]): boolean {
  const t = pages[s.page - 1];
  const first = s.ranges[0];
  const last = s.ranges.at(-1);
  if (t === undefined || !first || !last || s.ranges.some((r) => r.end > t.length)) return false;
  // Each character at most once: the ranges, in text order, never overlap.
  const sorted = [...s.ranges].sort((a, b) => a.start - b.start);
  if (sorted.some((r, i) => i > 0 && r.start < (sorted[i - 1] as Range).end)) return false;
  return (
    s.ranges.map((r) => t.slice(r.start, r.end)).join('\n') === s.exact &&
    t.slice(Math.max(0, first.start - 32), first.start) === s.prefix &&
    t.slice(last.end, last.end + 32) === s.suffix
  );
}
