# 0005 Opaque-origin reader (S1e, H3)

Status: accepted 2026-12-10 (real Safari 27.2; see the last section)

## Context

H3 and D2 put PDF.js in an `<iframe sandbox="allow-scripts" src="/reader/">` on the app's own host, so a hostile PDF runs in an opaque origin and cannot reach the app's storage. S1e listed the assumptions behind that as things to test. If any browser fails, the fallback is a separate registrable domain.

## What we measured

Spike code: `spikes/s1ef/` (git-excluded). pdfjs-dist 6.5.438, Playwright 1.65.2 headless on macOS arm64 (Apple silicon). Chromium is Playwright's headless shell 159.0.8154.6, Firefox 159.0, WebKit 27.2 (Playwright's build, not Safari).

Setup: the app (`app/`) creates the frame, waits for the reader's `hello` (checks `event.source` and `event.origin === 'null'`), transfers one `MessageChannel` port, then sends the PDF.js worker as bytes. The reader (`reader/main.js`, built as a classic IIFE by `build.mjs`) refuses to run unless `self.origin === 'null'`, starts the worker from a blob URL, and asks the app over the port for every CMap, standard font and wasm file through a custom `BinaryDataFactory`. The app only serves names matching `^[A-Za-z0-9_-][A-Za-z0-9_.-]*$` from three fixed folders. Each document carries its own CSP in a meta tag; the server sends no per-path headers.

Fixtures: `souls-of-black-folk-1903.pdf` (288 pages, JPX and JBIG2 scans with OCR text, non-embedded Courier) from `packages/fixtures`, plus three files from mozilla/pdf.js `test/pdfs` at tag `v6.5.438` (Apache-2.0), kept in `spikes/s1ef/pdfs/` only: `90ms_rksj_h_sample.pdf` (CJK, predefined CMap), `nonembedded_type1_tounicode.pdf` (non-embedded Helvetica), `issue19326.pdf` (JPEG 2000).

### Assumptions

| Assumption | Chromium | Firefox | WebKit | Result |
| --- | --- | --- | --- | --- |
| `sandbox="allow-scripts"` gives an opaque origin | `self.origin` is `null`; `parent.document`, `localStorage`, `document.cookie` all throw SecurityError | same | same | holds |
| Reader must be a classic script | classic IIFE runs | runs | runs | holds |
| Module worker from a blob URL in the opaque origin | fails (error event) | works | works | breaks in Chromium: the PDF.js worker must also be a classic script. `build.mjs` bundles `pdf.worker.mjs` as an IIFE |
| `'self'` matches anything in an opaque-origin document | `script-src 'self'` loads `/reader/reader.js`; `frame-ancestors 'self'` header lets the app frame it | same | same | `'self'` matches the URL's origin, not the opaque one. Explicit origin also works |
| Blob worker under the reader CSP | needs `worker-src blob:`; `worker-src 'self'` and a missing `worker-src` (falls back to `script-src`) both block it | same | same | `worker-src blob:` required |
| wasm in the blob worker | needs `'wasm-unsafe-eval'` in `script-src`; the worker inherits the reader's policy | same | same | required |
| Assets through custom factories | works | works | works | holds; see option names below |
| Real worker, not the fake one | asserted in every open | same | same | holds |

PDF.js 6.5.438 option names: there is one `BinaryDataFactory` option (a class with `fetch({ kind, filename })`, kinds `cMapUrl`, `standardFontDataUrl`, `wasmUrl`), not separate CMap, standard-font and wasm factories. It is only used with `useWorkerFetch: false`. Standard fonts only go through it with `useSystemFonts: false`; the default (`true` in browsers) asks the OS for the 14 base fonts instead.

Real-worker check: the reader passes its own `Worker` as `GlobalWorkerOptions.workerPort`, then asserts `loadingTask._worker.port === worker`, counts messages from that worker (21 to 57 per small file, about 19,600 for the 288-page book), and checks `globalThis.pdfjsWorker` is undefined in the reader. With `workerPort` PDF.js has no fake-worker fallback. Its default `workerSrc` path would wrap the worker in a module blob, which fails in Chromium (row above).

### Fixtures (every browser)

| File | Asset requested through the port | Extracted text | Render |
| --- | --- | --- | --- |
| `90ms_rksj_h_sample.pdf` | `90ms-RKSJ-H.bcmap`, `Adobe-Japan1-UCS2.bcmap`, `LiberationSans-Regular.ttf` | `Hello ASCII\n日本語テスト` | 859 to 896 non-black/white pixels |
| `nonembedded_type1_tounicode.pdf` | `LiberationSans-Regular.ttf` | `óº€íºXABéê` | 392 to 428 |
| `issue19326.pdf` | `openjpeg.wasm` | empty: its only text op (`JPX`) sits outside the MediaBox | 1,269 to 1,321 (the pdf.js unit test asks for > 1,000) |
| `souls-of-black-folk-1903.pdf` | `openjpeg.wasm`, `jbig2.wasm`, `FoxitFixed.pfb` | all 288 pages | all 288 pages |

So JPEG 2000 plus text extraction is covered by the book, not by `issue19326.pdf` alone.

### Selection round-trip

The reader turns a DOM selection in its text layer into `{page, start, end, exact, prefix, suffix}` (32-character context) and posts it. The app checks integers in range, length at most 5,000, and that `exact`, `prefix` and `suffix` equal slices of the page text the reader sent on open. A programmatic `Range` on page 10 of the book (33 characters) and on the one-line small file passed validation in all three browsers. A real mouse drag in WebKit also produced a valid selection.

### Responsiveness

While the reader opened the 288-page book and, page by page, extracted text, rendered to a canvas at scale 1 and built the text layer, a 50 ms `setTimeout` loop on the app's main thread recorded its worst lateness. Three fresh pages per browser:

| Browser | App worst lateness per run (ms) | Max | Median | Reader's own worst (ms) | Total time (median) |
| --- | --- | --- | --- | --- | --- |
| Chromium | 19, 10, 15 | 19 | 15 | 19, 10, 15 | 14.4 s |
| Firefox | 78, 24, 24 | 78 | 24 | 78, 26, 23 | 19.6 s |
| WebKit | 61, 57, 80 | 80 | 61 | 73, 83, 147 | 30.9 s |

Earlier exploratory runs of the same code (3 per browser) peaked at 59 (Chromium), 56 (Firefox) and 89 ms (WebKit). Worst seen in any run: 89 ms. In Chromium and Firefox the app and reader numbers match almost exactly: the sandboxed frame shares the app's event loop, so any long task in the reader lands on the app.

### Site-wide CSP header

- Header `frame-ancestors 'self'` on every path plus the meta CSPs: handshake, all assets, render and selection pass in all three.
- The app's full CSP as a site-wide header: the reader inherits `worker-src 'self'`, the blob worker is blocked, and the open hangs with no error (Chromium once closed the page instead). So the reader cannot share the app's header policy.

## Result

Pass in Chromium, Firefox and WebKit: handshake, every asset, render, extraction and the selection round-trip all ran on a real worker. Worst lateness was 80 ms in the final runs (89 ms in any run), under the 200 ms bar. Real Safari is pending.

Final CSPs (meta tags):

- App: `default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self'; frame-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'`
- Reader: `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src blob:; style-src 'self'; img-src blob: data:; base-uri 'none'; form-action 'none'`
- Optional site-wide header: `frame-ancestors 'self'`

## Decision

H3's opaque-origin approach holds in Playwright's three engines; keep D2 and do not buy a second domain unless the Safari check fails. Concretely:

- Ship the reader and the PDF.js worker as classic IIFE scripts. Never use module scripts or module workers in the reader.
- Pass a `Worker` built from a blob through `GlobalWorkerOptions.workerPort`; do not use `workerSrc`.
- Serve CMaps, standard fonts and wasm through `BinaryDataFactory` over the port, with `useWorkerFetch: false` and `useSystemFonts: false`, and an allowlist of file names on the app side.
- Put each document's CSP in a meta tag. The static host may send only `frame-ancestors 'self'` site-wide.

## Follow-ups

- Add a worker start timeout in the reader: a blocked or broken worker hangs silently with `workerPort`.
- `useWorkerFetch: false` turns off PDF.js's ICC colour support (qcms wasm and the CMYK profile). Check whether S1d's text hashes or any fixture depend on it.
- The reader shares the app's main thread. These numbers are from an Apple silicon Mac; repeat the probe on a low-end Chromebook before M3 sign-off, and render pages lazily in M3 instead of all 288. PDF.js 6's OffscreenCanvas renderer worker (`GlobalWorkerOptions.rendererPorts`) was not tried.
- `img-src blob: data:` in the reader CSP was not shown to be needed; drop it if M3 runs clean without it.
- Firefox logs "The execution of microtasks on this page was reordered to avoid unsafe execution" for the reader on the large file. Harmless here; note it if it shows up in M3.
- The reader's canonical text here is raw item text plus `\n` on `hasEOL`. M3 swaps in extractor v1 (NFKC, empty items dropped) with a mapping back to text-layer offsets.

## Manual Safari check

1. In a terminal: `cd spikes/s1ef && pnpm install && node build.mjs && node server.mjs` (needs local port binding).
2. In Safari, open `http://localhost:8701/`. Open the Web Inspector console (Develop > Show Web Inspector) to see errors.
3. Click "run reader checks". Within a few seconds the box under the buttons should show:
   - `handshake` with `"selfOrigin":"null"` and `SecurityError` for `parentDocument`, `localStorage` and `cookie`.
   - `issue19326.pdf` with `"ok":true` and `openjpeg.wasm` in `wasmUrl`.
   - `nonembedded_type1_tounicode.pdf` with `"page1":"óº€íºXABéê"` and `LiberationSans-Regular.ttf`.
   - `90ms_rksj_h_sample.pdf` with `"page1":"Hello ASCII\n日本語テスト"` and `90ms-RKSJ-H.bcmap`.
   - In every line `"portIsOurWorker":true`, `"workerMsgs"` above 0 and `"fakeWorkerGlobal":false`.
4. Drag-select part of "Hello ASCII" in the frame at the bottom. A `selection` line must appear with `"valid":true`.
5. Click "open 288-page PDF" and wait (about 30 s). The line `souls (all pages)` must show `"ok":true`, `"pages":288`, `openjpeg.wasm` and `jbig2.wasm`, and `appWorstLatenessMs` under 200. Run it 3 times (reload between runs) and write down each number.
6. Check the console for CSP errors or "fake worker" warnings.
7. Record the Safari version, pass or fail and the three lateness numbers here, then set Status to accepted. If any step fails, H3 falls back to a separate domain.

## Follow-up 2026-12-09: CPU throttling as a slow-device stand-in

This is emulation on the same Apple silicon Mac, not a Chromebook. Chromium 159.0.8154.6 headless shell, the same 288-page lateness test as above (`spikes/s1ef/throttle.mjs`, results in `results-throttle-4x.json` and `results-throttle-6x.json`), with CDP `Emulation.setCPUThrottlingRate` applied before the reader starts. Fresh browser per run, 3 runs per rate.

What got throttled:

- App page: yes.
- Reader iframe: yes, through the page. It never showed up as its own target (no out-of-process iframe), so it runs in the app's renderer, and the reader's own worst lateness matched the app's in every run.
- PDF.js worker (and the app's `cite-worker.js`): no. Chromium answers "Operation is only supported for pages, not workers". A busy loop on about:blank confirms it: at 6x the main thread took 351 to 372 ms against 60 to 66 ms at 1x, while the same loop in a dedicated worker took 59 to 63 ms at both rates. So parsing and text extraction ran at full Mac speed; only main-thread work (canvas render, text layer, messages) was slowed.

| Rate | App worst lateness per run (ms) | Max | Median | Total open time per run (s) | Median total |
| --- | --- | --- | --- | --- | --- |
| 4x | 117, 86, 109 | 117 | 109 | 24.8, 24.5, 23.8 | 24.5 s |
| 6x | 218, 138, 112 | 218 | 138 | 41.0, 41.3, 32.1 | 41.0 s |

All 6 runs opened all 288 pages on our worker (`portIsOurWorker` true).

Result: 4x passes (worst 117 ms, under 200). 6x fails the bar in 1 of 3 runs (218 ms). Since the worker was not slowed, a real slow device would likely do worse than these numbers. This supports rendering pages lazily in M3 instead of all 288 at once; the real Chromebook check is still open.

## Safari 27.2 (real Safari, safaridriver, 2026-12-09)

- Reader checks pass: opaque origin (`self.origin` null; parent, `localStorage` and cookies throw), real worker on every file, CMaps, standard font and `openjpeg.wasm` fetched, CJK text `Hello ASCII\n日本語テスト`.
- A real mouse drag in the frame gave a selection with `"valid":true`.
- 288 pages, all rendered at once: two runs finished, worst app lateness 773 ms and 146 ms. Later runs in the same automated window hung, so there is no third number. The 773 ms run fails the 200 ms bar in all-pages mode; M3 renders only visible pages and must rerun this probe in Safari.

## Safari 27.2, M3 reader in the app (safaridriver, 2026-12-09)

- The app's reader (M3, visible pages only) opened the 288-page book and scrolled to page 288 in two runs. The lateness probe recorded nothing in those runs (it was injected before the read page loaded).
- With the probe fixed, the next runs hung: one had no reader after 90 s, one stopped answering WebDriver and left Safari attached to a dead session, so no lateness number was taken. This repeats the spike's "later runs hung" note. Whether it is the automation window or the reader is unknown; it needs a by-hand check.
- The Joule PDF opened, a real mouse drag captured a note, and the highlight redrew after a backup restore (`docs/poc-result.md`, "Real Safari run").

## Safari 27.2, rerun (safaridriver, 2026-12-10)

- Lateness on the 288-page book, opened in the app and scrolled to page 288: worst 9, 21 and 5 ms over 3 runs, no throttling (WebDriver can't throttle Safari). Bar 200 ms. The probe is live: on the same page it read 3 ms idle and 287 ms after a 300 ms busy loop.
- The hang came back once: the first app-flow runs this morning stalled twice at Back up and once with no 6-page reader after 90 s. The next 15 reader opens (8 in a row by reload and new session, 4 app flows, 3 lateness runs) all opened in about 0.5 s. Still unexplained; it hasn't recurred since.
