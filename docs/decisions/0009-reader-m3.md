# 0009 Reader (M3) and the checkpoint

Status: accepted (H3's real-Safari rerun from 0005 is still open)

## Context

M3 built the reader decided in 0004 (canonical text, extractor v1b) and 0005 (opaque-origin frame), and ends at the checkpoint: M1's goldens green, H2 and H3 at their PRD thresholds, no threshold changes (D13). This records what was built, where it differs from the plan, and the gate results.

## What was built

- `packages/core/src/reader/canonical.ts`: extractor v1b over text items, plus an exact map between raw offsets (the text layer's DOM text) and canonical ones (NFKC). The map works per cluster: a base character with its combining marks is normalized on its own, and the result must equal whole-page NFKC. If it doesn't, that page has no map, and capture and drawing stay off on it. An offset inside a cluster snaps outward, so a selection never splits a ligature or a character from its marks. `textDivs` index k is text item k (pdf.js 6.5.438 pushes empty items to `textDivs` but not to the DOM), so a raw offset is `base[k] + offset`.
- `packages/core/src/reader/protocol.ts`: the message types and their checks. Integers in range, a quote of 5,000 characters at most, 32-character context, asset names matching the safe pattern. `checkSelection` requires the quote, prefix and suffix to equal the stored text at those offsets.
- `apps/reader`: a classic IIFE `reader.js` and `pdf.worker.js` built with the vite `build()` API (`build.mjs`). The PDF.js cmaps, standard fonts, wasm and licence are copied into `apps/web/static/reader/pdfjs/`, which is git-ignored and rebuilt by `pnpm build`. Reader CSP: `script-src 'self' 'wasm-unsafe-eval'; worker-src blob:`. The guard refuses any origin but `null`. The worker start has a 30 s timeout. Pages and text layers render only within 150% of the viewport and are released beyond it. Selections are clamped to one page and trimmed of whitespace. Highlights are drawn from canonical offsets → raw → DOM `Range.getClientRects`.
- `apps/web`: `lib/reader.ts` hosts the frame (`sandbox="allow-scripts"`), checks the hello once (`e.source`, `e.origin === 'null'`) and transfers one `MessageChannel` port. Assets are served only from the three PDF.js folders. `/read?p=&s=&b=` is the PoC read screen: it hash-checks, shows a capture panel with "Save note" (it asks for the printed page once per file and stores `pageOffset`), saves the three selectors with `locator` and `blob`, and sends stored highlights to draw. Each attached file gets a "Read" link.

## Where it differs from the plan

1. **The app does the live hash check.** The plan has the app send stored page text to the reader. Instead, the reader sends its live canonical text on every open, and the app hashes it against the stored text: it stores the text on the first open, and on a mismatch it turns capture off with a message. The reader never needs the stored text, and the check runs where the data lives. Highlights are sent to the reader only after the text matched.
2. **Read and Back are full page loads.** The project page holds the single-writer Web Lock (M0). After a client-side navigation the read page opened read-only, because the old page hadn't released the lock yet.
3. **File bytes are stored as an ArrayBuffer, not a Blob.** WebKit refuses Blobs in IndexedDB in ephemeral sessions ("Error preparing Blob/File data to be stored"), which includes Safari private windows. Attaching a PDF had been failing there since M2. Blobs written by M2 are still read. The IndexedDB helper now rejects with the request's error: a failed `put` leaves `tx.error` null, so the user saw nothing.
4. **Only the page is CPU-throttled in the lateness probe.** Chromium refuses `Emulation.setCPUThrottlingRate` for workers ("only supported for pages"), as it did in S1e, so the numbers compare like for like. The pdf.js worker runs on its own thread either way.
5. **The timing probe runs alone.** In one full run it shared the CPU with the three H2 runs and measured 162 to 244 ms, with open time doubled. It is now its own Playwright project (`timing`) that runs after all the others.
6. **M4 runs out of order, in parallel.** The user approved starting M4 (Checks) in its own worktree before this checkpoint. M4 doesn't depend on the reader, so re-scoping at the checkpoint wouldn't waste its work. M5 and M6 stay after M3.

## H2 (anchoring): pass

`e2e/anchoring.test.ts`, reports in `e2e/results/h2-<browser>.json`. For each of the 120 frozen passages, the harness finds the words with its own DOM text search: NFKC per character over the text layer's text nodes, with `<br>` as a line end. A line end matches a space, and a line-end hyphen is accepted both joined and kept. It selects them with a real `Range` and saves through the app's panel, then asserts the quote and page. After the saves commit, it reloads and checks that the drawn highlight covers every word box of its own range by at least 90%, a criterion fixed before the first run.

| Browser | Hits | Smallest word-box cover | Stored page text |
| --- | --- | --- | --- |
| Chromium | 120/120 (20/20 per fixture) | 99.9% | same hash as the others, all 6 fixtures |
| Firefox | 120/120 (20/20 per fixture) | 100% | same |
| WebKit | 120/120 (20/20 per fixture) | 99.5% | same |

The first run scored 96/120 in Chromium, from two harness bugs and no app bugs:
- The eclipse paper is a tagged PDF. Its first `.textLayer span` is a `markedContent` wrapper with `display: contents`, which is never visible, so waiting on it timed out for all 20 passages.
- The harness reloaded before the last note's IndexedDB write had committed.

The harness now waits on text spans and on `saving === 0`. The perfect score got its independent recheck: two bugs planted in the reader were both caught.

| Planted bug | Result | Misses |
| --- | --- | --- |
| Capture starts 2 characters late | 0/120 | wrong quotes |
| Highlights drawn 20 characters late | 0/120 | 60 without an overlay, 60 with too little |

## H3 (reader isolation): pass in the three engines; real Safari still open

- The handshake, assets, worker, render, extraction, capture and re-render run in Chromium, Firefox and WebKit: the H2 runs above go through all of it.
- The lateness probe opened the 288-page book and scrolled through it to page 288, at 6x CPU throttling in Chromium (`e2e/lateness.test.ts`). App worst lateness was 95, 98 and 70 ms in the first three runs, and 62, 56 and 59 ms in the second three, all on a quiet machine. The all-pages S1e result at 6x was 218 ms. The bar is 200 ms.
- Recheck, since the result beat the baseline by more than 2x:
  - The throttle holds on the read page: a fixed loop takes 16 ms unthrottled and 98 to 104 ms at 6x.
  - The probe registers a forced 300 ms block as 304 ms.
- Real Safari: 0005's manual steps (Safari, all three engines named in H3) haven't been rerun against the M3 reader. 0005 also recorded a 773 ms all-pages run in Safari, which lazy rendering is meant to fix. Until that rerun passes, H3 is a pass for Chromium, Firefox and WebKit, not for Safari itself.

## Checkpoint

- M1 goldens: `golden:cite` 115/115, `golden:notes` 3/3.
- H2: 120/120 in each browser. That's at or above 99%, so H2 passes.
- H3: passes in the engines that can be automated. The Safari rerun from 0005 is the one open item.
- Over appetite: no.

Known gaps for v1:
- A page whose clusters don't normalize to the whole-page NFKC has capture turned off silently: there's no message. None of the fixtures has one.
- The app CSP blocks the inline `style` attributes of `app.html` and SvelteKit's route announcer (console errors since M0).
