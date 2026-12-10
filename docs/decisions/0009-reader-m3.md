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

## After the checkpoint: Codex review and state audit

Codex reviewed the M3 range for code quality and ran a state audit with the `/state-audit` method: 18 findings, 14 distinct after merging duplicates. All were checked against the code. Taken and fixed:

- **Rotated pages.** The reader CSS lacked the viewer's `[data-main-rotation]` transforms and `--scale-round-*` variables, and the text scale left out `viewport.userUnit`. On a page rotated by 90°, the highlight sat in a band over the wrong lines; screenshots of a rotated copy of the Joule paper show it before and after. H2 can't see this kind of bug: it compares the highlight with the text layer, and the two shift together. The canvas is what the reader sees.
- **Evicted pages kept their canvas.** `unrender` now drops the render task, the text layer and the canvas, and zeroes the canvas's backing store. A generation token stops a late render of an evicted page.
- **Render failures were hidden.** Canvas errors were swallowed and text-layer errors became unhandled rejections. Cancels (`RenderingCancelledException`, `AbortException`) are now ignored, and real failures reach the reader's error message.
- **Unmapped pages were silent.** A page with no exact offset map now shows "Notes are off on page …".
- **Page-text results.** One result is accepted per open. Saving requires checked text and no capture-off state. A storage error in the check shows as a message instead of leaving capture off without a word.
- **A selection made while the text was being checked was dropped.** The app now asks the reader to re-send it.
- **"Note saved" appeared before the write committed.** The read page now shows the session's Saving… / Saved state, like the project page.
- **An asset whose body failed to download** left the reader waiting forever. It now gets a failed reply.
- **Attaching the same file again erased its confirmed page offset and page-text reference.** `attachBlob` now merges with the existing reference.
- **Harness.**
  - Coverage is now measured by sampling points: `getClientRects` returns overlapping boxes, which summed areas counted twice. The highlight may lie at most 10% outside the words.
  - The six page-text hashes are frozen and asserted in every browser, which tests H2's "page text differs between browsers" kill line directly.
  - Notes are found by id rather than by count.

Declined, with reasons in the run's `decisions.md`:
- A non-numeric printed page: "xii" is a valid locator.
- A too-long selection leaves the earlier draft in place: no wrong data.
- A lock-takeover race: possible only, M0 code, and nothing is lost.

A second Codex round on the fixes found 7 more, all fixed:
- My one-result-per-open check skipped validation in a read-only tab, so saved highlights didn't draw there. A test now opens a second tab, and it fails without the fix.
- Two page-text results could still race.
- A forced re-send could reset a printed page the user had typed.
- The excess check gave every box the same weight regardless of size.
- A render-setup failure escaped the error message.
- An asset request had no deadline.
- The two timing tests could run at once.

A new test checks that a page scrolled far away gives back its canvas and draws again. Declined:
- "Saved" can show after a failed IndexedDB write. That code is in M0's `ProjectSession` and is shared with the project page, so it's a separate fix.
- Automated tests for rotation and for an injected render failure: rotation was checked by screenshots.

Found while rerunning:
- **Firefox under load could send one selection twice.** Its `selectionchange` events for a single change arrived more than 100 ms apart and split across the debounce. The second copy brought back the draft just saved: the harness saved it as the next passage and ran one behind for four passages (116/120). The reader now sends a selection only when it differs from the last one sent. A regression test fires an extra `selectionchange` after a save; it fails without the fix. H2 is 120/120 in all three browsers again, under heavy machine load.
- **Timing tests ran in parallel with the rest.** Both timing tests, M1's paste timing included, are tagged `@timing` and run alone, after everything else.
- **The lateness gate is not re-measured after the fixes.** The machine was loaded by parallel sessions (load average 11 to 16). Under that load, the fixed reader measured 153 to 549 ms and the pre-fix reader 408 to 432 ms, in back-to-back runs. That shows no sign of a regression, but it isn't a gate number. The gate numbers above came from a quiet machine; rerun the probe when the machine is quiet.

Known gap for v1: the app CSP blocks the inline `style` attributes of `app.html` and SvelteKit's route announcer (console errors since M0).
