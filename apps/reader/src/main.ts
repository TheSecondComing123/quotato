import './guard';
import {
  type CanonicalPage,
  canonicalPage,
  itemAt,
  readingOrder,
  selection,
  type TextItemLike,
  toRaw,
} from '@quotato/core/reader/canonical';
import { type FromReader, type Highlight, MAX_QUOTE, type ToReader } from '@quotato/core/reader/protocol';
import * as pdfjs from 'pdfjs-dist';

// The reader (R7, decision 0005): PDF.js in an opaque-origin frame. It keeps no storage; everything goes
// to the app over one MessagePort, and the app checks it.
const SCALE = 1.25;
const appOrigin = location.origin; // the URL's origin; this document's own origin is opaque
const pagesEl = document.getElementById('pages') as HTMLElement;
let port: MessagePort;
let worker: Worker | undefined;
let doc: pdfjs.PDFDocumentProxy | undefined;
let assetFailed = false;
let highlights: Highlight[] = [];

type Content = Awaited<ReturnType<pdfjs.PDFPageProxy['getTextContent']>>;
interface PageState {
  n: number;
  el: HTMLElement;
  viewport: pdfjs.PageViewport;
  content: Content;
  canon: CanonicalPage | null; // null: no exact offset map, so no capture or drawing on this page
  order: number[]; // the items in reading order
  rendered: boolean;
  gen: number; // bumps on every render and unrender, so a late render of an evicted page stops
  canvas?: HTMLCanvasElement;
  divs?: HTMLElement[];
  divIndex?: Map<Element, number>;
  task?: pdfjs.RenderTask;
  textLayer?: pdfjs.TextLayer;
}
const pages: PageState[] = [];

const send = (m: FromReader) => port.postMessage(m);

// CMaps, standard fonts and wasm come from the app over the port; the app allowlists names.
let reqId = 0;
const pendingAssets = new Map<number, { resolve: (d: Uint8Array) => void; reject: (e: Error) => void }>();
class PortBinaryDataFactory {
  fetch({ kind, filename }: { kind: 'cMapUrl' | 'standardFontDataUrl' | 'wasmUrl'; filename: string }) {
    const id = ++reqId;
    return new Promise<Uint8Array>((resolve, reject) => {
      pendingAssets.set(id, {
        resolve,
        reject: (e) => {
          if (kind === 'cMapUrl') assetFailed = true;
          reject(e);
        },
      });
      send({ type: 'asset-req', id, kind, filename });
    });
  }
}

const withTimeout = <T>(p: Promise<T>, ms: number, message: string) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(message)), ms))]);

async function open(data: ArrayBuffer) {
  const task = pdfjs.getDocument({
    data: new Uint8Array(data),
    useWorkerFetch: false,
    useSystemFonts: false,
    BinaryDataFactory: PortBinaryDataFactory,
    enableXfa: false,
  });
  // With `workerPort` a blocked worker hangs silently (decision 0005 follow-up).
  doc = await withTimeout(task.promise, 30_000, 'The PDF reader did not start.');
  const texts: string[] = [];
  const unmapped: number[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale: SCALE });
    const el = document.createElement('div');
    el.className = 'page';
    el.dataset.page = String(n);
    el.style.width = `${viewport.width}px`;
    el.style.height = `${viewport.height}px`;
    el.style.setProperty('--total-scale-factor', String(SCALE * viewport.userUnit));
    pagesEl.append(el);
    const content = await page.getTextContent({ disableNormalization: true, includeMarkedContent: true });
    const items = content.items as TextItemLike[];
    const canon = canonicalPage(items);
    const raw = items.map((i) => (i.str === undefined ? '' : i.str + (i.hasEOL ? '\n' : ''))).join('');
    texts.push(canon?.text ?? raw.normalize('NFKC'));
    if (!canon) unmapped.push(n);
    pages.push({ n, el, viewport, content, canon, order: readingOrder(items), rendered: false, gen: 0 });
    visible.observe(el);
  }
  send({ type: 'pages', pages: texts, complete: !assetFailed, labels: await doc.getPageLabels() });
  if (unmapped.length) {
    send({ type: 'error', message: `Notes are off on page ${unmapped.join(', ')}: its text can't be mapped exactly.` });
  }
}

// Pages render only near the viewport (decision 0005: all 288 at once is too slow at 6x throttling).
const visible = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      const ps = pages[Number((e.target as HTMLElement).dataset.page) - 1];
      if (!ps) continue;
      if (e.isIntersecting) render(ps).catch((err: unknown) => renderFailed(ps, err));
      else unrender(ps);
    }
  },
  { rootMargin: '150% 0px' },
);

const cancelled = (e: unknown) =>
  e instanceof Error && (e.name === 'RenderingCancelledException' || e.name === 'AbortException');

function renderFailed(ps: PageState, e: unknown) {
  if (!cancelled(e)) send({ type: 'error', message: `Page ${ps.n} could not be drawn.` });
}

async function render(ps: PageState) {
  if (ps.rendered || !doc) return;
  ps.rendered = true;
  const gen = ++ps.gen;
  const page = await doc.getPage(ps.n);
  if (ps.gen !== gen) return;
  const { viewport } = ps;
  const dpr = devicePixelRatio || 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width * dpr);
  canvas.height = Math.floor(viewport.height * dpr);
  canvas.style.width = `${viewport.width}px`;
  canvas.style.height = `${viewport.height}px`;
  const textDiv = document.createElement('div');
  textDiv.className = 'textLayer';
  ps.el.append(canvas, textDiv);
  ps.canvas = canvas;
  const textLayer = new pdfjs.TextLayer({ textContentSource: ps.content, container: textDiv, viewport });
  ps.textLayer = textLayer;
  ps.task = page.render({ canvas, viewport, ...(dpr !== 1 && { transform: [dpr, 0, 0, dpr, 0, 0] }) });
  ps.task.promise.catch((e: unknown) => renderFailed(ps, e));
  try {
    await textLayer.render();
  } catch (e) {
    renderFailed(ps, e);
    return;
  }
  if (ps.gen !== gen) return;
  ps.divs = textLayer.textDivs;
  ps.divIndex = new Map(ps.divs.map((d, i) => [d, i]));
  draw(ps);
}

// Drops every reference to the page's canvas and spans, and empties the canvas's backing store, so an
// evicted page holds no pixels.
function unrender(ps: PageState) {
  if (!ps.rendered) return;
  ps.rendered = false;
  ps.gen++;
  ps.task?.cancel();
  ps.textLayer?.cancel();
  if (ps.canvas) ps.canvas.width = ps.canvas.height = 0;
  ps.el.replaceChildren();
  delete ps.task;
  delete ps.textLayer;
  delete ps.canvas;
  delete ps.divs;
  delete ps.divIndex;
}

// A raw offset as a DOM point in the text layer. Empty items and line ends have no text node, so a start
// moves forward to the next text and an end moves back to the previous one.
function domPoint(ps: PageState, raw: number, side: 'start' | 'end'): [Text, number] | null {
  if (!ps.canon || !ps.divs) return null;
  let { k, offset } = itemAt(ps.canon, raw);
  const text = (i: number) => {
    const node = ps.divs?.[i]?.firstChild;
    return node instanceof Text && node.isConnected && node.length > 0 ? node : null;
  };
  if (side === 'start') {
    for (; k < ps.divs.length; k++, offset = 0) {
      const t = text(k);
      if (t && offset < t.length) return [t, offset];
    }
    return null;
  }
  if (offset === 0) k--;
  for (offset = offset === 0 ? Number.POSITIVE_INFINITY : offset; k >= 0; k--, offset = Number.POSITIVE_INFINITY) {
    const t = text(k);
    if (t) return [t, Math.min(offset, t.length)];
  }
  return null;
}

function draw(ps: PageState) {
  ps.el.querySelector('.hl-layer')?.remove();
  if (!ps.canon || !ps.divs) return;
  const layer = document.createElement('div');
  layer.className = 'hl-layer';
  const origin = ps.el.getBoundingClientRect();
  for (const h of highlights) {
    if (h.page !== ps.n) continue;
    const a = domPoint(ps, toRaw(ps.canon, h.start, 'start'), 'start');
    const b = domPoint(ps, toRaw(ps.canon, h.end, 'end'), 'end');
    if (!a || !b) continue;
    const range = document.createRange();
    range.setStart(...a);
    range.setEnd(...b);
    for (const r of range.getClientRects()) {
      if (r.width < 0.5 || r.height < 0.5) continue;
      const d = document.createElement('div');
      d.className = 'hl';
      d.dataset.note = h.id;
      d.dataset.tone = h.tone;
      d.style.left = `${r.left - origin.left}px`;
      d.style.top = `${r.top - origin.top}px`;
      d.style.width = `${r.width}px`;
      d.style.height = `${r.height}px`;
      layer.append(d);
    }
  }
  ps.el.querySelector('.textLayer')?.before(layer);
}

// A selection boundary as a page and raw offset. A boundary between elements (a drag that ends past the
// text) snaps to the nearest text node inside: forward for a start, back for an end.
function rawPoint(node: Node, offset: number, side: 'start' | 'end'): { n: number; k: number; raw: number } | null {
  let t: Text | null = null;
  let off = offset;
  if (node instanceof Text) t = node;
  else {
    const at = document.createRange();
    at.setStart(node, offset);
    const walk = document.createTreeWalker(pagesEl, NodeFilter.SHOW_TEXT);
    for (let c = walk.nextNode(); c; c = walk.nextNode()) {
      const before = at.comparePoint(c, 0) > 0; // c starts after the boundary
      if (side === 'start' && before) {
        t = c as Text;
        off = 0;
        break;
      }
      if (side === 'end') {
        if (before) break;
        t = c as Text;
        off = (c as Text).length;
      }
    }
  }
  const span = t?.parentElement;
  const ps = pages[Number(span?.closest<HTMLElement>('.page')?.dataset.page) - 1];
  const k = span && ps?.divIndex?.get(span);
  if (!ps?.canon || k === undefined || k === null) return null;
  return { n: ps.n, k, raw: (ps.canon.base[k] as number) + off };
}

// A selection is sent once: `selectionchange` can fire again for an unchanged selection (Firefox under
// load splits one change across the debounce), and a repeat would bring back a draft the user just saved.
// `force` re-sends it after the app dropped one that came before the page text was checked.
let lastSent = '';
// True when the selection as it is now is one the app has: sent now, or sent before unchanged.
function capture(force = false): boolean {
  const sel = getSelection();
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
    lastSent = '';
    return false;
  }
  const r = sel.getRangeAt(0);
  const a = rawPoint(r.startContainer, r.startOffset, 'start');
  if (!a) return false;
  const ps = pages[a.n - 1] as PageState;
  if (!ps.canon) return false;
  let b = rawPoint(r.endContainer, r.endOffset, 'end');
  // Clamped to one page: a selection that runs on ends at its first page's end, in reading order.
  const last = ps.order.at(-1) ?? 0;
  if (!b || b.n !== a.n) b = { n: a.n, k: last, raw: ps.canon.base[last + 1] ?? ps.canon.raw.length };
  // The browser's range follows content order; only its two ends count, taken in reading order.
  const s = selection(ps.canon, a, b, ps.order);
  if (!s) return false;
  if (s.exact.length > MAX_QUOTE) {
    send({ type: 'error', message: 'That selection is too long for one note.' });
    return false;
  }
  const key = `${a.n}:${JSON.stringify(s.ranges)}`;
  if (key === lastSent && !force) return true;
  lastSent = key;
  send({ type: 'selection', page: a.n, ...s });
  return true;
}

let selTimer: ReturnType<typeof setTimeout> | undefined;
document.addEventListener('selectionchange', () => {
  clearTimeout(selTimer);
  selTimer = setTimeout(() => capture(), 100);
});

// Text that runs left to right, with its boxes: what keyboard selection moves over.
const horizontal = (ps: PageState) =>
  (ps.divs ?? []).flatMap((d) => {
    const r = d.getBoundingClientRect();
    return d.firstChild instanceof Text && d.firstChild.length && r.width >= r.height ? [{ t: d.firstChild, r }] : [];
  });

// Keyboard capture: Shift with an arrow selects by word or line, starting at the top of the page in view,
// and Enter hands the selection to the app's capture controls.
document.addEventListener('keydown', (e) => {
  const sel = getSelection();
  if (!sel) return;
  if (e.key === 'Enter' && !sel.isCollapsed) {
    e.preventDefault();
    // The selection as it is now goes first: the port keeps order, so the app opens the controls on it.
    // A selection that can't be a note (too long) doesn't open the controls on an older draft.
    clearTimeout(selTimer);
    if (capture()) send({ type: 'key', key: 'Enter' });
    return;
  }
  const word = e.key === 'ArrowRight' || e.key === 'ArrowLeft';
  const down = e.key === 'ArrowDown';
  if (!e.shiftKey || !(word || down || e.key === 'ArrowUp')) return;
  e.preventDefault();
  // A caret off screen (Firefox keeps one wherever it last was, or the reader scrolled on) doesn't count; one
  // in view, such as the last capture's end, does. A selection being made carries on wherever it is.
  const caret = sel.rangeCount && pagesEl.contains(sel.anchorNode) ? sel.getRangeAt(0).cloneRange() : undefined;
  caret?.collapse(false);
  const at = caret && (caret.getClientRects()[0] ?? sel.focusNode?.parentElement?.getBoundingClientRect());
  if (!at || (sel.isCollapsed && (at.bottom <= 0 || at.top >= innerHeight))) {
    // The first line wholly on screen, on whichever page shows one, not the first item in content order
    // (often a margin stamp).
    const line = ({ r }: { r: DOMRect }) => Math.round(r.top / 4) * 1e5 + r.left;
    const first = pages
      .flatMap((ps) => (ps.divs ? horizontal(ps) : []))
      .filter(({ r }) => r.top >= 0 && r.bottom <= innerHeight)
      .sort((a, b) => line(a) - line(b))[0];
    if (!first) return;
    sel.collapse(first.t, 0);
  }
  const focus = sel.focusNode;
  if (word) {
    // Non-standard but in Chromium, Firefox and WebKit.
    (sel as Selection & { modify(a: string, d: string, g: string): void }).modify(
      'extend',
      e.key === 'ArrowRight' ? 'forward' : 'backward',
      'word',
    );
  } else if (focus instanceof Text && focus.parentElement) {
    // The browser's own line step jumps around absolutely placed text (Firefox: to the document's end), so
    // the next line is found by its box: the nearest one below or above, at the same x. It stays on the page.
    const ps = pages[Number(focus.parentElement.closest<HTMLElement>('.page')?.dataset.page) - 1];
    const cur = focus.parentElement.getBoundingClientRect();
    const x = cur.left + (cur.width * sel.focusOffset) / focus.length;
    const beyond = horizontal(ps as PageState).filter(({ r }) =>
      down ? r.top >= cur.bottom - cur.height * 0.3 : r.bottom <= cur.top + cur.height * 0.3,
    );
    if (!beyond.length) return;
    const tops = beyond.map(({ r }) => r.top);
    const lineTop = down ? Math.min(...tops) : Math.max(...tops);
    const gap = (r: DOMRect) => Math.max(r.left - x, x - r.right, 0);
    const to = beyond
      .filter(({ r }) => Math.abs(r.top - lineTop) < cur.height * 0.5)
      .reduce((a, b) => (gap(b.r) < gap(a.r) ? b : a));
    sel.extend(to.t, Math.max(0, Math.min(to.t.length, Math.round(((x - to.r.left) / to.r.width) * to.t.length))));
  }
  // Keep the moving end in view, scrolled by its own box.
  if (!sel.focusNode) return;
  const end = document.createRange();
  end.setStart(sel.focusNode, sel.focusOffset);
  const box = end.getBoundingClientRect();
  if (box.bottom > innerHeight) scrollBy(0, box.bottom - innerHeight + 24);
  else if (box.top < 0) scrollBy(0, box.top - 24);
});

function onMessage({ data: m }: MessageEvent<ToReader>) {
  if (m.type === 'init') {
    worker = new Worker(URL.createObjectURL(new Blob([m.worker], { type: 'text/javascript' })));
    pdfjs.GlobalWorkerOptions.workerPort = worker;
    send({ type: 'ready' });
  } else if (m.type === 'asset') {
    const p = pendingAssets.get(m.id);
    pendingAssets.delete(m.id);
    if (m.ok) p?.resolve(new Uint8Array(m.data));
    else p?.reject(new Error(m.error));
  } else if (m.type === 'open') {
    open(m.pdf).catch((e: unknown) =>
      send({ type: 'error', message: e instanceof Error ? e.message : 'The PDF could not be opened.' }),
    );
  } else if (m.type === 'capture') {
    capture(true);
  } else if (m.type === 'focus') {
    getSelection()?.collapseToEnd();
  } else if (m.type === 'draw') {
    highlights = m.highlights;
    for (const ps of pages) if (ps.divs) draw(ps);
  }
}

addEventListener('message', function onPort(e) {
  if (e.source !== parent || e.origin !== appOrigin || e.data?.type !== 'port' || !e.ports[0]) return;
  removeEventListener('message', onPort);
  port = e.ports[0];
  port.onmessage = onMessage;
});
parent.postMessage({ type: 'hello' }, appOrigin);
