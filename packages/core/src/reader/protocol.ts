// Messages over the reader's MessageChannel (R7, decision 0005). The reader runs PDF.js on untrusted files,
// so everything it sends is checked here before the app uses it.

// A question's colour slot past 3 has no tint of its own and shows as unsorted (ui/Chip.svelte).
export type Tone = 'q1' | 'q2' | 'q3' | 'unsorted';

export interface Highlight {
  id: string;
  tone: Tone;
  page: number; // 1-based physical page
  start: number; // canonical offsets
  end: number;
}

export type ToReader =
  | { type: 'init'; worker: ArrayBuffer }
  | { type: 'asset'; id: number; ok: true; data: ArrayBuffer }
  | { type: 'asset'; id: number; ok: false; error: string }
  | { type: 'open'; pdf: ArrayBuffer }
  | { type: 'capture' } // re-send the current selection: one made before the page text was checked was dropped
  | { type: 'draw'; highlights: Highlight[] }
  | { type: 'focus' }; // back to the reader after a capture, the selection collapsed to its end

export type AssetKind = 'cMapUrl' | 'standardFontDataUrl' | 'wasmUrl';

export type FromReader =
  | { type: 'ready' }
  | { type: 'asset-req'; id: number; kind: AssetKind; filename: string }
  | { type: 'pages'; pages: string[]; complete: boolean }
  | { type: 'selection'; page: number; start: number; end: number; exact: string; prefix: string; suffix: string }
  | { type: 'key'; key: 'Enter' } // the frame has focus while reading; only these keys are forwarded
  | { type: 'error'; message: string };

export const MAX_QUOTE = 5000;
export const MAX_PAGES = 10_000;
const MAX_PAGE_TEXT = 1_000_000;
const MAX_MESSAGE = 2000;
const SAFE_NAME = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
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
        typeof m.complete === 'boolean'
        ? { type: 'pages', pages: m.pages as string[], complete: m.complete }
        : null;
    case 'selection':
      return int(m.page, 1, MAX_PAGES) &&
        int(m.start, 0, MAX_PAGE_TEXT) &&
        int(m.end, 1, MAX_PAGE_TEXT) &&
        m.start < m.end &&
        m.end - m.start <= MAX_QUOTE &&
        str(m.exact, MAX_QUOTE) &&
        str(m.prefix, 32) &&
        str(m.suffix, 32)
        ? {
            type: 'selection',
            page: m.page,
            start: m.start,
            end: m.end,
            exact: m.exact,
            prefix: m.prefix,
            suffix: m.suffix,
          }
        : null;
    case 'key':
      return m.key === 'Enter' ? { type: 'key', key: m.key } : null;
    case 'error':
      return str(m.message, MAX_MESSAGE) ? { type: 'error', message: m.message } : null;
    default:
      return null;
  }
}

// The quote and its context must be exactly the stored canonical text at those offsets (R7).
export function checkSelection(s: Extract<FromReader, { type: 'selection' }>, pages: string[]): boolean {
  const t = pages[s.page - 1];
  if (t === undefined || s.end > t.length) return false;
  return (
    t.slice(s.start, s.end) === s.exact &&
    t.slice(Math.max(0, s.start - 32), s.start) === s.prefix &&
    t.slice(s.end, s.end + 32) === s.suffix
  );
}
