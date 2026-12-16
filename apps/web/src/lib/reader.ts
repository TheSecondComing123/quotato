import { type FromReader, type Highlight, parseFromReader, type ToReader } from '@quotato/core/reader/protocol';
import HASHES from '../../static/reader/hashes.json' with { type: 'json' };

// The app's side of the reader channel (R7, decision 0005). The frame is opaque-origin and sandboxed; it
// gets one MessagePort, and every message it sends back is parsed before use.
const ASSET_DIRS = {
  cMapUrl: '/reader/pdfjs/cmaps/',
  standardFontDataUrl: '/reader/pdfjs/standard_fonts/',
  wasmUrl: '/reader/pdfjs/wasm/',
} as const;

export interface ReaderEvents {
  pages(pages: string[], missing: 'fonts' | 'text' | null, labels: string[] | null): void;
  selection(s: Extract<FromReader, { type: 'selection' }>): void;
  clear(): void;
  view(page: number): void;
  scale(scale: number): void;
  highlight(id: string): void;
  key(key: Extract<FromReader, { type: 'key' }>['key']): void;
  password(wrong: boolean): void;
  unreadable(): void;
  notice(kind: 'clamped' | 'long' | 'clip', page: number): void;
  clipped(page: number, rect: [number, number, number, number], png: ArrayBuffer): void;
  error(message: string): void;
}

export interface Reader {
  open(pdf: ArrayBuffer): void;
  draw(highlights: Highlight[]): void;
  capture(): void;
  focus(): void;
  goto(page: number, id?: string): void;
  zoom(scale: number): void;
  look(dark: boolean, white: boolean): void;
  clip(on: boolean): void;
  password(password: string): void;
  readonly frame: HTMLIFrameElement;
  destroy(): void;
}

// The reader document, inline so it opens offline (decision 0016). Its script and style are the built files, matched
// by the hashes in both this policy and the app's; the app's origin is the one parent it talks to.
async function readerDoc() {
  const [script, style] = await Promise.all(
    ['/reader/reader.js', '/reader/reader.css'].map(async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`no ${url}`);
      return res.text();
    }),
  );
  const csp = `default-src 'none'; script-src '${HASHES.script}' 'wasm-unsafe-eval'; worker-src blob:; style-src '${HASHES.style}'; base-uri 'none'; form-action 'none'`;
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="app-origin" content="${location.origin}"><title>reader</title><style>${style}</style><div id="pages"></div><script>${script}</script>`;
}

export function startReader(host: HTMLElement, on: ReaderEvents): Promise<Reader> {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.title = 'PDF reader';
  iframe.className = 'reader-frame';
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The reader did not start.')), 15_000);
    async function onHello(e: MessageEvent) {
      // Checked once: only this frame, running in an opaque origin, gets the port.
      if (e.source !== iframe.contentWindow || e.origin !== 'null' || e.data?.type !== 'hello') return;
      removeEventListener('message', onHello);
      const { port1: port, port2 } = new MessageChannel();
      iframe.contentWindow?.postMessage({ type: 'port' }, '*', [port2]);
      const post = (m: ToReader, transfer: Transferable[] = []) => port.postMessage(m, transfer);
      let ready = () => {};
      const isReady = new Promise<void>((r) => {
        ready = r;
      });
      port.onmessage = async ({ data }) => {
        const m = parseFromReader(data);
        if (!m) return on.error('The reader sent something the app does not accept.');
        if (m.type === 'ready') ready();
        else if (m.type === 'pages') on.pages(m.pages, m.missing, m.labels);
        else if (m.type === 'selection') on.selection(m);
        else if (m.type === 'selection-clear') on.clear();
        else if (m.type === 'view') on.view(m.page);
        else if (m.type === 'scale') on.scale(m.scale);
        else if (m.type === 'hl-click') on.highlight(m.id);
        else if (m.type === 'key') on.key(m.key);
        else if (m.type === 'password') on.password(m.wrong);
        else if (m.type === 'unreadable') on.unreadable();
        else if (m.type === 'notice') on.notice(m.kind, m.page);
        else if (m.type === 'clipped') on.clipped(m.page, m.rect, m.png);
        else if (m.type === 'error') on.error(m.message);
        else if (m.type === 'asset-req') {
          // The name is already checked against a safe pattern; the folder comes from the kind.
          // Every request gets a reply, or the reader waits on it forever; the deadline covers the body too.
          const data = await fetch(ASSET_DIRS[m.kind] + m.filename, { signal: AbortSignal.timeout(30_000) })
            .then((res) => (res.ok ? res.arrayBuffer() : null))
            .catch(() => null);
          if (!data) return post({ type: 'asset', id: m.id, ok: false, error: `no ${m.filename}` });
          post({ type: 'asset', id: m.id, ok: true, data }, [data]);
        }
      };
      const worker = await (await fetch('/reader/pdf.worker.js')).arrayBuffer();
      post({ type: 'init', worker }, [worker]);
      await isReady;
      clearTimeout(timer);
      resolve({
        open: (pdf) => post({ type: 'open', pdf }, [pdf]),
        draw: (highlights) => post({ type: 'draw', highlights }),
        capture: () => post({ type: 'capture' }),
        focus: () => {
          iframe.focus();
          post({ type: 'focus' });
        },
        goto: (page, id) => post({ type: 'goto', page, ...(id && { id }) }),
        zoom: (scale) => post({ type: 'zoom', scale }),
        look: (dark, white) => post({ type: 'look', dark, white }),
        clip: (on) => post({ type: 'clip', on }),
        password: (password) => post({ type: 'password', password }),
        frame: iframe,
        destroy: () => {
          port.close();
          iframe.remove();
        },
      });
    }
    addEventListener('message', onHello);
    readerDoc().then((doc) => {
      iframe.srcdoc = doc;
      host.append(iframe);
    }, reject);
  });
}
