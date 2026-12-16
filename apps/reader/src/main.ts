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
import { CLIP_SCALE, MAX_CLIP_BYTES, MAX_CLIP_SIDE } from '@quotato/core/reader/clip';
import {
  type FromReader,
  type Highlight,
  MAX_QUOTE,
  READER_KEYS,
  type ReaderKey,
  type ToReader,
} from '@quotato/core/reader/protocol';
import * as pdfjs from 'pdfjs-dist';

// The reader (R7, decision 0005): PDF.js in an opaque-origin frame. It keeps no storage; everything goes
// to the app over one MessagePort, and the app checks it.
const DEFAULT_SCALE = 1.25; // the app's 100%
const PAGE_GUTTER = 32; // #pages' side padding, the margin markers' room (reader.css)
let scale = DEFAULT_SCALE;
// The app writes this document (decision 0016) and names its own origin in it; this document's origin is opaque.
const appOrigin = (document.querySelector('meta[name=app-origin]') as HTMLMetaElement).content;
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
  base: pdfjs.PageViewport; // at scale 1
  viewport: pdfjs.PageViewport;
  content: Content;
  canon: CanonicalPage | null; // null: no exact offset map, so no capture or drawing on this page
  order: number[]; // the items in reading order
  prepared: boolean; // false: its text didn't load, and drawing it tries again
  rendered: boolean;
  gen: number; // bumps on every render and unrender, so a late render of an evicted page stops
  canvas?: HTMLCanvasElement;
  divs?: HTMLElement[];
  divIndex?: Map<Element, number>;
  task?: pdfjs.RenderTask;
  textLayer?: pdfjs.TextLayer;
}
const pages: PageState[] = [];
// Each page's text as sent, and the pages whose text didn't load: when the last of those reads on Try again, the
// whole text goes again, so capture can come back.
const texts: string[] = [];
const unread = new Set<number>();
let labels: string[] | null = null;

const send = (m: FromReader, transfer: Transferable[] = []) => port.postMessage(m, transfer);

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

let unlock: ((password: string) => void) | undefined;

async function open(data: ArrayBuffer) {
  const task = pdfjs.getDocument({
    data: new Uint8Array(data),
    useWorkerFetch: false,
    useSystemFonts: false,
    BinaryDataFactory: PortBinaryDataFactory,
    enableXfa: false,
  });
  // A locked file asks the app, which asks the student; that wait has no time limit.
  let asked = false;
  task.onPassword = (update: (password: string) => void, reason: number) => {
    asked = true;
    unlock = update;
    send({ type: 'password', wrong: reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD });
  };
  try {
    // With `workerPort` a blocked worker hangs silently (decision 0005 follow-up).
    doc = await Promise.race([
      task.promise,
      new Promise<never>((_, reject) =>
        setTimeout(() => asked || reject(new Error('The PDF reader did not start.')), 30_000),
      ),
    ]);
  } catch (e) {
    if (e instanceof Error && e.name === 'InvalidPDFException') return send({ type: 'unreadable' });
    throw e;
  }
  unlock = undefined;
  // The first page fits the frame's width, but never past the default: a wide window keeps 100%. A first page that
  // won't load leaves the rest, sized by the next one that does.
  let first: pdfjs.PageViewport | undefined;
  for (let n = 1; !first && n <= doc.numPages; n++)
    first = await doc.getPage(n).then(
      (p) => p.getViewport({ scale: 1 }),
      () => undefined,
    );
  if (!first) return send({ type: 'unreadable' });
  const room = document.documentElement.clientWidth - 2 * PAGE_GUTTER;
  // A page too wide even at 20% (a poster) scrolls sideways.
  scale = Math.min(DEFAULT_SCALE, Math.max(DEFAULT_SCALE / 5, room / first.width));
  send({ type: 'scale', scale });
  labels = await doc.getPageLabels();
  const unmapped: number[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const el = document.createElement('div');
    el.className = 'page';
    el.dataset.page = String(n);
    el.dataset.label = `p. ${labels?.[n - 1]?.trim() || n}`;
    el.append(placeholder(el));
    pagesEl.append(el);
    const ps: PageState = {
      n,
      el,
      base: first,
      viewport: first,
      content: { items: [], styles: {}, lang: null },
      canon: null,
      order: [],
      prepared: false,
      rendered: false,
      gen: 0,
    };
    size(ps);
    pages.push(ps);
    // One page that won't read leaves the rest readable; its text is missing, so capture is off.
    await prepare(ps).catch(() => unread.add(n));
    texts.push(textOf(ps));
    if (ps.prepared && !ps.canon) unmapped.push(n);
    visible.observe(el);
  }
  sendPages();
  if (unmapped.length) {
    send({ type: 'error', message: `Notes are off on page ${unmapped.join(', ')}: its text can't be mapped exactly.` });
  }
}

function textOf(ps: PageState) {
  const items = ps.content.items as TextItemLike[];
  const raw = items.map((i) => (i.str === undefined ? '' : i.str + (i.hasEOL ? '\n' : ''))).join('');
  return ps.canon?.text ?? raw.normalize('NFKC');
}

const sendPages = () =>
  send({ type: 'pages', pages: texts, missing: assetFailed ? 'fonts' : unread.size ? 'text' : null, labels });

async function prepare(ps: PageState) {
  if (!doc) return;
  const page = await doc.getPage(ps.n);
  const content = await page.getTextContent({ disableNormalization: true, includeMarkedContent: true });
  const items = content.items as TextItemLike[];
  ps.base = page.getViewport({ scale: 1 });
  ps.content = content;
  ps.canon = canonicalPage(items);
  ps.order = readingOrder(items);
  ps.prepared = true;
  size(ps);
}

function size(ps: PageState) {
  ps.viewport = ps.base.clone({ scale });
  ps.el.style.width = `${ps.viewport.width}px`;
  ps.el.style.height = `${ps.viewport.height}px`;
  ps.el.style.setProperty('--total-scale-factor', String(scale * ps.viewport.userUnit));
}

// Every page at the new scale, the page in view kept where it was; observing again re-renders the visible ones.
function zoom(to: number) {
  const at = pageAt(innerHeight / 2);
  const before = at && (innerHeight / 2 - at.el.getBoundingClientRect().top) / at.el.offsetHeight;
  scale = to;
  for (const ps of pages) {
    unrender(ps);
    size(ps);
    visible.unobserve(ps.el);
    visible.observe(ps.el);
  }
  if (at && before !== undefined)
    scrollBy(0, at.el.getBoundingClientRect().top + before * at.el.offsetHeight - innerHeight / 2);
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

// Flat paper with the page's label until it draws; the spinner shows only after 400 ms (reader.css).
function placeholder(el: HTMLElement) {
  const label = document.createElement('span');
  label.className = 'lbl';
  label.append(Object.assign(document.createElement('span'), { className: 'spin' }), el.dataset.label ?? '');
  return label;
}

// In place of that page only; the others are unaffected.
function renderFailed(ps: PageState, e: unknown, gen = ps.gen) {
  if (cancelled(e) || ps.gen !== gen) return;
  unrender(ps);
  const box = document.createElement('div');
  box.className = 'failed';
  const again = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Try again' });
  again.addEventListener('click', () => render(ps).catch((err: unknown) => renderFailed(ps, err)));
  box.append(Object.assign(document.createElement('p'), { textContent: "This page didn't draw." }), again);
  ps.el.replaceChildren(box);
}

async function render(ps: PageState) {
  if (ps.rendered || !doc) return;
  ps.rendered = true;
  const gen = ++ps.gen;
  ps.el.querySelector('.failed')?.replaceWith(placeholder(ps.el));
  if (!ps.prepared) {
    await prepare(ps);
    texts[ps.n - 1] = textOf(ps);
    if (unread.delete(ps.n) && !unread.size) sendPages();
  }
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
  // No background: the paper is the page's own, so a tint under the canvas shows through around the ink.
  // PDF.js makes an opaque context from a canvas, so it gets one with alpha. Its renderer worker can't load
  // in this sandbox anyway, so pages already render on this thread.
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  ps.task = page.render({
    canvasContext: ctx,
    canvas: null,
    viewport,
    background: 'rgba(0,0,0,0)',
    ...(dpr !== 1 && { transform: [dpr, 0, 0, dpr, 0, 0] }),
  });
  ps.task.promise.then(
    () => {
      if (ps.gen !== gen) return;
      ps.el.classList.toggle('white', mostlyPicture(canvas));
      ps.el.classList.add('drawn');
    },
    (e: unknown) => renderFailed(ps, e, gen),
  );
  try {
    await textLayer.render();
  } catch (e) {
    renderFailed(ps, e, gen);
    return;
  }
  if (ps.gen !== gen) return;
  ps.divs = textLayer.textDivs;
  ps.divIndex = new Map(ps.divs.map((d, i) => [d, i]));
  draw(ps);
}

// A page more than 60% covered by opaque pixels is a picture (a scan, a photo): it stays white in dark mode
// instead of turning into a negative, and its tints go over it (UI plan, Dark pages).
function mostlyPicture(canvas: HTMLCanvasElement) {
  const w = 48;
  const h = 64;
  const small = document.createElement('canvas');
  small.width = w;
  small.height = h;
  const c = small.getContext('2d', { willReadFrequently: true });
  if (!c || !canvas.width) return false;
  c.drawImage(canvas, 0, 0, w, h);
  const px = c.getImageData(0, 0, w, h).data;
  let opaque = 0;
  for (let i = 3; i < px.length; i += 4) if ((px[i] as number) > 200) opaque++;
  return opaque > 0.6 * w * h;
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
  ps.el.classList.remove('drawn');
  ps.el.replaceChildren(placeholder(ps.el));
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

let flashId: string | undefined; // a highlight to flash once it's drawn, after a goto to a page not yet rendered

function draw(ps: PageState) {
  ps.el.querySelector('.hl-layer')?.remove();
  for (const m of ps.el.querySelectorAll('.marker')) m.remove();
  if (!ps.canon || !ps.divs) return;
  const layer = document.createElement('div');
  layer.className = 'hl-layer';
  const origin = ps.el.getBoundingClientRect();
  const marked = new Set<string>();
  for (const h of highlights) {
    if (h.page !== ps.n) continue;
    const a = domPoint(ps, toRaw(ps.canon, h.start, 'start'), 'start');
    const b = domPoint(ps, toRaw(ps.canon, h.end, 'end'), 'end');
    if (!a || !b) continue;
    const range = document.createRange();
    range.setStart(...a);
    range.setEnd(...b);
    // One box a line, not one a text span: span boxes abut or overlap, which breaks the underline between
    // them and doubles the tint where they cross.
    const lines: DOMRect[] = [];
    for (const r of range.getClientRects()) {
      if (r.width < 0.5 || r.height < 0.5) continue;
      const i = lines.findIndex(
        (l) =>
          Math.abs(l.top - r.top) <= 1 &&
          Math.abs(l.bottom - r.bottom) <= 1 &&
          r.left <= l.right + 2 &&
          r.right >= l.left - 2,
      );
      const l = lines[i];
      if (!l) {
        lines.push(r);
        continue;
      }
      const [left, top] = [Math.min(l.left, r.left), Math.min(l.top, r.top)];
      lines[i] = new DOMRect(left, top, Math.max(l.right, r.right) - left, Math.max(l.bottom, r.bottom) - top);
    }
    for (const r of lines) {
      const d = document.createElement('div');
      d.className = h.active ? 'hl active' : 'hl';
      d.dataset.note = h.id;
      d.dataset.tone = h.tone;
      d.style.left = `${r.left - origin.left}px`;
      d.style.top = `${r.top - origin.top}px`;
      d.style.width = `${r.width}px`;
      d.style.height = `${r.height}px`;
      layer.append(d);
      // One marker a note, beside its first line; a passage across a column break has one range a column.
      if (marked.has(h.id)) continue;
      marked.add(h.id);
      const m = document.createElement('span');
      m.className = 'marker';
      m.dataset.tone = h.tone;
      m.textContent = h.tone === 'unsorted' ? '•' : h.tone.slice(1);
      m.style.top = `${r.top - origin.top + (r.height - 18) / 2}px`;
      ps.el.append(m);
    }
  }
  ps.el.querySelector('canvas')?.before(layer);
  if (flashId && layer.querySelector(`[data-note="${CSS.escape(flashId)}"]`)) flash(flashId);
}

function flash(id: string) {
  flashId = undefined;
  const boxes = document.querySelectorAll<HTMLElement>(`.hl[data-note="${CSS.escape(id)}"]`);
  boxes[0]?.scrollIntoView({ block: 'center' });
  for (const b of boxes) {
    b.classList.remove('flash');
    void b.offsetWidth; // restart the animation
    b.classList.add('flash');
  }
}

// The page asked for is the one in view at once: a jump that doesn't scroll (both pages fit, or the highlight is
// already in view) sends no scroll event.
function goto(n: number, id?: string) {
  const ps = pages[n - 1];
  if (!ps) return;
  jumped = n;
  if (id && document.querySelector(`.hl[data-note="${CSS.escape(id)}"]`)) flash(id);
  else {
    flashId = id;
    ps.el.scrollIntoView({ block: 'start' });
  }
  if (n === viewed) return;
  viewed = n;
  send({ type: 'view', page: n });
}

// The page at a height in the view: the one the line crosses, or the nearest below it.
function pageAt(y: number) {
  return pages.find((ps) => ps.el.getBoundingClientRect().bottom > y);
}

// The page a jump asked for is the one in view while it's on screen, until the student scrolls: a short page put at
// the top can leave its neighbour at the middle.
let jumped = 0;
for (const type of ['wheel', 'keydown', 'touchstart', 'pointerdown'])
  addEventListener(type, () => (jumped = 0), { passive: true });
const onScreen = (ps: PageState | undefined) => {
  const r = ps?.el.getBoundingClientRect();
  return !!r && r.bottom > 0 && r.top < innerHeight;
};

let viewed = 0;
let viewFrame = 0;
addEventListener('scroll', () => {
  if (lastSent) {
    // The app's menu sits over the selection; it closes when the text moves. Enter brings it back.
    lastSent = '';
    send({ type: 'selection-clear' });
  }
  cancelAnimationFrame(viewFrame);
  viewFrame = requestAnimationFrame(() => {
    if (!onScreen(pages[jumped - 1])) jumped = 0;
    const n = jumped || pageAt(innerHeight / 2)?.n;
    if (!n || n === viewed) return;
    viewed = n;
    send({ type: 'view', page: n });
  });
});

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
    if (lastSent) send({ type: 'selection-clear' });
    lastSent = '';
    return false;
  }
  const r = sel.getRangeAt(0);
  const a = rawPoint(r.startContainer, r.startOffset, 'start');
  if (!a) return false;
  const ps = pages[a.n - 1] as PageState;
  if (!ps.canon) return false;
  const end = rawPoint(r.endContainer, r.endOffset, 'end');
  // Clamped to one page: a selection that runs on ends at its first page's end, in reading order.
  const last = ps.order.at(-1) ?? 0;
  const clamped = !end || end.n !== a.n;
  const b = clamped ? { n: a.n, k: last, raw: ps.canon.base[last + 1] ?? ps.canon.raw.length } : end;
  // The browser's range follows content order; only its two ends count, taken in reading order.
  const s = selection(ps.canon, a, b, ps.order);
  if (!s) return false;
  if (s.exact.length > MAX_QUOTE) {
    send({ type: 'notice', kind: 'long', page: a.n });
    return false;
  }
  const key = `${a.n}:${JSON.stringify(s.ranges)}`;
  if (key === lastSent && !force) return true;
  lastSent = key;
  const box = r.getBoundingClientRect();
  send({
    type: 'selection',
    page: a.n,
    ...s,
    rect: { x: box.left, y: box.top, w: box.width, h: box.height },
    ...(pointer && { point: pointer }),
    word: doubled && !/\s/.test(s.exact),
  });
  if (clamped) send({ type: 'notice', kind: 'clamped', page: a.n });
  return true;
}

// Where the mouse let go, for the app's menu; a keyboard selection has none. While the button is down the
// selection is still being made, so nothing is sent until it comes up.
let pointer: { x: number; y: number } | undefined;
let dragging = false;
let doubled = false; // a double-click selects a word, which is often a lookup
document.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  pointer = undefined;
  dragging = true;
  doubled = false;
  if (lastSent) {
    lastSent = '';
    send({ type: 'selection-clear' });
  }
});
document.addEventListener('mouseup', (e) => {
  if (!dragging) return;
  dragging = false;
  pointer = { x: e.clientX, y: e.clientY };
  // The selection settles after mouseup in some engines (a double-click's word).
  clearTimeout(selTimer);
  selTimer = setTimeout(() => capture(), 0);
});
document.addEventListener('dblclick', () => {
  doubled = true;
  lastSent = ''; // the same word again still opens nothing, but its box and flag are new
  clearTimeout(selTimer);
  selTimer = setTimeout(() => capture(), 0);
});
document.addEventListener('keydown', () => {
  pointer = undefined;
});
// A click on a highlight, not a drag, opens its card in the app.
document.addEventListener('click', (e) => {
  if (!getSelection()?.isCollapsed) return;
  for (const b of document.querySelectorAll<HTMLElement>('.hl')) {
    const r = b.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom && b.dataset.note)
      return send({ type: 'hl-click', id: b.dataset.note });
  }
});

let selTimer: ReturnType<typeof setTimeout> | undefined;
document.addEventListener('selectionchange', () => {
  if (dragging) return;
  clearTimeout(selTimer);
  selTimer = setTimeout(() => capture(), 100);
});

// Clipping (V9): a drag over a page crops that region at CLIP_SCALE and sends it as a PNG, once; then it's reading again.
const MIN_CLIP = 8; // CSS pixels: a click or a slip of the hand isn't a clip
let clipping = false;
let clipDrag: { ps: PageState; x: number; y: number; box: HTMLElement; id: number } | undefined;

function setClipping(on: boolean) {
  clipping = on;
  document.body.classList.toggle('clipping', on);
  clipDrag?.box.remove();
  clipDrag = undefined;
  if (on) getSelection()?.removeAllRanges();
}

// A pointer's place on the page, held inside it.
function inPage(ps: PageState, e: PointerEvent) {
  const r = ps.el.getBoundingClientRect();
  return {
    x: Math.min(Math.max(e.clientX - r.left, 0), r.width),
    y: Math.min(Math.max(e.clientY - r.top, 0), r.height),
  };
}

// The region drawn again at CLIP_SCALE, whatever the zoom, on white: a page's own pixels at this zoom are neither fixed
// nor sharp. `at` is the box in CSS pixels on the page; the rectangle sent is in PDF units.
async function crop(ps: PageState, at: { left: number; top: number; right: number; bottom: number }) {
  const unit = (v: number) => Math.round((v / scale) * 100) / 100;
  const rect: [number, number, number, number] = [unit(at.left), unit(at.top), unit(at.right), unit(at.bottom)];
  const width = Math.round((rect[2] - rect[0]) * CLIP_SCALE);
  const height = Math.round((rect[3] - rect[1]) * CLIP_SCALE);
  if (!doc || width < 1 || height < 1 || width > MAX_CLIP_SIDE || height > MAX_CLIP_SIDE)
    return send({ type: 'notice', kind: 'clip', page: ps.n });
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  const page = await doc.getPage(ps.n);
  await page.render({
    canvasContext: ctx,
    canvas: null,
    viewport: ps.base.clone({ scale: CLIP_SCALE, offsetX: -rect[0] * CLIP_SCALE, offsetY: -rect[1] * CLIP_SCALE }),
    background: '#ffffff',
  }).promise;
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
  canvas.width = canvas.height = 0;
  if (!blob) throw new Error('no picture');
  const png = await blob.arrayBuffer();
  if (png.byteLength > MAX_CLIP_BYTES) return send({ type: 'notice', kind: 'clip', page: ps.n });
  send({ type: 'clipped', page: ps.n, rect, png }, [png]);
}

// Capture phase and cancelled, so the drag starts no selection and the pen and selection code never see it.
document.addEventListener(
  'pointerdown',
  (e) => {
    if (!clipping || e.button !== 0 || clipDrag) return;
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>('.page') : null;
    const ps = pages[Number(el?.dataset.page) - 1];
    if (!ps?.rendered) return;
    e.preventDefault();
    e.stopPropagation();
    const box = Object.assign(document.createElement('div'), { className: 'clip-box' });
    ps.el.append(box);
    ps.el.setPointerCapture(e.pointerId);
    clipDrag = { ps, ...inPage(ps, e), box, id: e.pointerId };
  },
  true,
);
document.addEventListener('mousedown', (e) => clipping && e.preventDefault(), true);
document.addEventListener('pointermove', (e) => {
  if (!clipDrag || e.pointerId !== clipDrag.id) return;
  const { ps, x, y, box } = clipDrag;
  const p = inPage(ps, e);
  box.style.left = `${Math.min(x, p.x)}px`;
  box.style.top = `${Math.min(y, p.y)}px`;
  box.style.width = `${Math.abs(p.x - x)}px`;
  box.style.height = `${Math.abs(p.y - y)}px`;
});
document.addEventListener('pointerup', (e) => {
  if (!clipDrag || e.pointerId !== clipDrag.id) return;
  const { ps, x, y, box } = clipDrag;
  const p = inPage(ps, e);
  box.remove();
  clipDrag = undefined;
  const at = { left: Math.min(x, p.x), top: Math.min(y, p.y), right: Math.max(x, p.x), bottom: Math.max(y, p.y) };
  if (at.right - at.left < MIN_CLIP || at.bottom - at.top < MIN_CLIP) return;
  setClipping(false);
  crop(ps, at).catch(() => send({ type: 'notice', kind: 'clip', page: ps.n }));
});
document.addEventListener('pointercancel', () => {
  clipDrag?.box.remove();
  clipDrag = undefined;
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
  if (e.key !== 'Enter' && (READER_KEYS as readonly string[]).includes(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey)
    return send({ type: 'key', key: e.key as ReaderKey });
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
  } else if (m.type === 'goto') {
    goto(m.page, m.id);
  } else if (m.type === 'zoom') {
    zoom(m.scale);
  } else if (m.type === 'look') {
    document.body.classList.toggle('dark', m.dark && !m.white);
  } else if (m.type === 'clip') {
    setClipping(m.on);
  } else if (m.type === 'password') {
    unlock?.(m.password);
  }
}

addEventListener('message', function onPort(e) {
  if (e.source !== parent || e.origin !== appOrigin || e.data?.type !== 'port' || !e.ports[0]) return;
  removeEventListener('message', onPort);
  port = e.ports[0];
  port.onmessage = onMessage;
});
parent.postMessage({ type: 'hello' }, appOrigin);
