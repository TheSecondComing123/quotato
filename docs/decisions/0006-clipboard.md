# 0006 Clipboard: ClipboardItem with worker-resolved promises

Status: accepted 2026-12-10 (real Safari 27.2; see the last section)

## Context

R3 copies a citation as rich HTML plus plain text. The text comes from `cite.worker`, so it is not ready inside the click handler. Safari only allows `navigator.clipboard.write` inside a user gesture, so the plan (S1f) calls `write` synchronously in the click handler with `ClipboardItem` blobs that are promises the worker resolves later.

## What we measured

Spike code: `spikes/s1ef/` (git-excluded). App page `app/index.html`, handler in `app/app.js`, stand-in worker `app/cite-worker.js`. Playwright 1.65.2, headless, macOS arm64. `node run.mjs <browser>` with `ONLY=clip`.

The click handler posts to the worker and, in the same tick, calls `navigator.clipboard.write([new ClipboardItem({'text/html': promise, 'text/plain': promise})])`. The worker replies after a delay of 50 ms, 3000 ms or 6000 ms, and puts the delay in the text so each copy is distinct (a stale clipboard cannot pass). Then the test presses Cmd+V in a contenteditable (paste handler reads `text/html`, sanitizes with DOMPurify 3.5.1 to `i, em, b, strong, span`) and in a textarea (plain paste).

| Browser | write() resolved | Rich paste keeps `<i>` | Plain paste equals text | All three delays | Write with no gesture (control) |
| --- | --- | --- | --- | --- | --- |
| Chromium 159 (headless shell, clipboard permissions granted) | yes | yes | yes | yes | refused without permissions; allowed once `clipboard-write` is granted |
| Firefox 159 | yes | yes (html arrives wrapped in `<html><body>`) | yes | yes | refused |
| WebKit 27.2 (Playwright build) | yes | yes (WebKit rewrites the html into spans plus `<i>`) | yes | yes | refused |

Readback with `navigator.clipboard.read()` returned both types with the exact bytes in Chromium and Firefox. WebKit refused `read()` from script (NotAllowedError), so WebKit's evidence is the paste event only.

The control writes from a timer 6 s after Playwright's last input. All three engines refused it with NotAllowedError when no clipboard permission was granted, so they do enforce user activation, and the click path passing is meaningful. Promises that resolve 6 s after the click still landed in every engine.

During the WebKit paste, the app page logged "Refused to apply a stylesheet ... style-src" errors under the app CSP (`style-src 'self'`). WebKit builds inline styles while it sanitizes the pasted html; the paste still worked and italics survived.

## What Playwright can't prove

- Playwright's WebKit is not Safari. Safari's clipboard rules (gesture check, the paste permission bubble, html sanitizing) live partly in the Safari app, not in WebKit.
- The headless clipboards are not the system pasteboard, so pasting into another app (Google Docs, Word, Pages) is untested.
- Chromium ran with clipboard permissions granted, which skips the activation check. The no-permission control shows the check exists; the click path was not rerun without permissions.

## Result

Pass in Chromium, Firefox and Playwright WebKit. Real Safari is still pending.

## Decision

Keep the S1f design: call `navigator.clipboard.write` synchronously in the click handler with promise-valued `ClipboardItem` entries resolved by `cite.worker`. Sanitize pasted html with DOMPurify on our side, since engines rewrite it differently (Firefox wraps it, WebKit converts it to spans).

## Follow-ups

- M1 step 6: compare the bytes handed to `ClipboardItem` against the goldens before the write, not after paste, since engines rewrite pasted html.
- If Safari fails the manual check: fall back to rendering the citation before the click (precompute on selection) and pass plain blobs.

## Manual Safari check

1. In a terminal: `cd spikes/s1ef && pnpm install && node build.mjs && node server.mjs` (needs local port binding).
2. In Safari (not Safari Technology Preview), open `http://localhost:8701/`.
3. Set "worker delay ms" to `50`, click "copy citation". The text next to the button must say `ok`.
4. Click into the empty box above the textarea (the contenteditable; it has no border) and press Cmd+V. "The Souls of Black Folk" must be italic and the line must end in `(delay 50)`.
5. Click into the textarea and press Cmd+V. It must show the plain line ending in `(delay 50)`.
6. Open TextEdit (Format > Make Rich Text), press Cmd+V: italics must survive there too.
7. Repeat steps 3 to 5 with delay `3000`. Note whether Safari shows a "Paste" bubble or refuses (status starting with `error:`).
8. Record pass or fail and the Safari version here, then set Status to accepted.

## Safari 27.2 (real Safari, safaridriver, 2026-12-09)

- Delay 50 ms: the write succeeded and the system clipboard (read with `pbpaste` and AppleScript) held both `text/plain` and `text/html`.
- Delay 3000 ms: inconclusive. The automated click did not register in that run, so the long-delay path is still unchecked in real Safari; M1's copy test covers it.

## Safari 27.2, the app (safaridriver, 2026-12-09)

A real click on "Copy with citation" in the app (cite worker render, short delay) put both `text/plain` and `text/html` on the system clipboard, with the title in `<i>`, before and after a backup restore. The 3000 ms path is still unchecked, so Status stays proposed.

## Safari 27.2, worker delays (safaridriver, 2026-12-10)

The spike page (`spikes/s1ef/safari.mjs copy`), a fresh page load per delay, the status read right after the click to prove the handler ran (the 2026-12-09 click never reached it):

| Delay | Status after click | Write | System clipboard |
| --- | --- | --- | --- |
| 50 ms | pending | ok | plain ends `(delay 50)`; HTML has `<i>The Souls of Black Folk</i>` |
| 3000 ms (twice) | pending | ok | same, `(delay 3000)` |
| 6000 ms | pending | ok | same, `(delay 6000)` |

Control: `navigator.clipboard.write` from a script with no click was refused (`NotAllowedError`), so the passes above went through Safari's gesture check.
