# Quotato PoC: result

Status: draft · Updated 2026-12-10 · Final once the manual checks below are in

Gates and kill lines are in [poc-prd.md](poc-prd.md); how each was built is in `docs/decisions/` and the log in [poc-plan.md](poc-plan.md).

## Verdict

**Go for v1, pending the open checks below.** Real Safari passed the app flow and H3's lateness bar; 0006's 3000 ms delay and a Chromebook run are still open. Every automated gate is green in Chromium, Firefox and WebKit, and the PRD's done-when flow passes end to end in all three. H1 tripped its kill line in S1c and the decision it calls for was made (D16: keep a style fork). What's left: one Safari clipboard case and a Chromebook.

## Hypotheses

| ID | Gate | Result | Status |
| --- | --- | --- | --- |
| H1 Citations | 30 / 30 golden cases match exactly; style fixes are tracked patches | 115 / 115 golden modes match (HTML and text) over 23 official cases (8 MLA, 15 Chicago) and 12 derived ones; 3 / 3 note goldens through the app's copy path. 13 cases needed patches, 8 of them NHD-only | Pass, with a style fork (D16, decision 0008) |
| H2 Anchoring | ≥ 99% of ≥ 100 highlights on 6 PDFs capture the right quote and page and redraw over the same words, in all three engines | 120 / 120 in each engine (20 / 20 per PDF), smallest word-box cover 99.9%; stored page text identical across engines | Pass (decision 0009) |
| H3 Reader isolation | Spike S1e passes in Chrome, Safari and Firefox | Passes in Chromium, Firefox and Playwright WebKit; app worst lateness on the 288-page book at 6x throttle 56–98 ms over 6 runs in M3, and 57, 99 and 72 ms after M5 (bar 200 ms) | Pass in the three engines and in real Safari 27.2: worst lateness 9, 21 and 5 ms on the 288-page book, unthrottled (decision 0005) |
| H4 Durability | A backup restores exactly in an empty browser | Equal state vector, delete set, records (edited field and tombstone included), file and page-text hashes; every highlight covers its words; in all three engines. Hostile files refused with their own code; every cap holds at its limit and fails one over | Pass (decision 0010) |
| H5 Checks | Recall ≥ 90% per code on frozen fixtures; ≤ 1 false flag per 20 clean entries | Recall 14 / 14 Q001, 4 / 4 Q002, 12 / 12 Q003, 4 / 4 Q009; false flags 3 / 178 (1.7%, Wilson 95% 0.6–4.8%) | Pass (M4) |

## The done-when flow

`e2e/flow.test.ts` runs the PRD's six steps in one test, in Chromium, Firefox and WebKit:

1. Paste a DOI in Quick cite; its MLA entry copies byte for byte as its golden.
2. Save as a project; add 9 more sources by DOI and ISBN (recorded responses) and one interview by hand. All 11 render.
3. Attach the Galileo arXiv PDF to its own looked-up source and highlight its 20 frozen passages. Each note has the expected page and its quote matches the passage.
4. Copy 3 notes with their citations.
5. Back up, then restore the download through "Open a backup" in a new, empty browser context.
6. The restored project's summary equals the original's. All 11 sources, 20 notes and the file are back. The 3 copies match byte for byte, and all 20 highlights cover their words (≥ 90% cover, ≤ 10% excess).

It passes in all three engines, about 16 to 21 s each. Two planted bugs fail it: Save as project dropping a source, and capture cutting a quote short.

One harness change: Playwright's WebKit can't fulfill a recorded redirect, so there the replay follows the recorded chain itself and serves the last response. Chromium and Firefox still get every hop, so the CSP is still tested on each redirect host.

## Requirement measurements

| Requirement | Bar | Measured | Note |
| --- | --- | --- | --- |
| R1 paste → citation | < 150 ms with recorded responses | 34–39 ms median in M1, 14 ms in M2; after M5, 15.0 ms median and 17.9 ms p95 over 20 runs | Pass. After M4 one run read 120 ms with Zoom and an Xcode build loading the machine; the rerun after M5 (load average 3.2) matches M2 |
| R3 copy bytes | Every mode equals its golden | All recorded and manual cases, all modes | Real Safari 27.2: a real click on "Copy with citation" put both `text/plain` and `text/html` on the system clipboard, italics kept, before and after restore. The 3000 ms worker delay from 0006 is still unchecked |
| R14 badge | At risk in Safari | Device only / Backed up / At risk tested as a pure function and in e2e | Pass in real Safari 27.2: `persisted()` false, badge At risk, then Backed up after the download |

## Still open

These decide whether the verdict above stands.

1. **0006's 3000 ms delay** in real Safari (click, wait for the worker, check the clipboard).
2. **A real Chromebook** (owner): the same app flow once, at 1366 × 768.

If Safari fails 0006, citations render before the click and the clipboard gets plain blobs (0006's fallback).

Also seen, not blocking: automated Safari stalled 3 times in its first runs on 2026-12-10 (twice at Back up, once opening the reader) and not in the 15 opens after. Cause unknown (0005).

## Real Safari run

Safari 27.2 through `safaridriver` (`e2e/real-safari.mjs`, results in `e2e/results/safari-app.json`), against the built app. Clicks, typing and the selection drag are real WebDriver input; each WebDriver session starts with empty website data, which stands in for clearing site data.

- Started empty; `navigator.storage.persisted()` false; badge At risk.
- Attached the Joule PDF; the reader opened 6 pages. A real mouse drag selected four lines on page 1; the saved note's quote equals the selection, and the highlight covers it (cover 1.0, excess 0).
- "Copy with citation": both clipboard flavors written, italics in the HTML.
- Back up downloaded `Safari check.quotato`; the badge turned Backed up.
- The system clipboard's plain text equals the app's copy bytes, and its HTML has the italics.
- A new session (empty) restored it through Open a backup: the summary equals the original, the note copies to the same bytes, and the highlight is redrawn over the same words (cover 1.0, excess 0).

Rerun on 2026-12-10 with the stricter pass check (empty sessions, At risk, the system clipboard): 4 passes in a row. Not rechecked by planting a bug in Safari; the same assertions caught planted bugs in Playwright (M5, M6).

Found here and fixed: Safari saves a second backup of the same project as `Safari check.quotato-2`, and "Open a backup" (`accept=".quotato"`) refused it (3 of 3 runs: "One or more files could not be selected"). The picker now has no filter; the importer refuses anything that isn't a backup (F001, e2e in three engines). With `Safari check.quotato` already in Downloads, real Safari saved `-2` and restored it with every check passing.

## Known and left for v1

- Q002 flags quotes from web pages with no locator; v1 makes it depend on the source kind (ui-plan.md, build step 5).
- The M4 checks run on every edit: about 9 ms at 40 sources × 5 notes.
- Quick cite has no unload guard while a write is pending (the project page has one).
- H5's three known false flags: two Shang chapters that cross-reference a book elsewhere in the list (MLA allows it), and two translations of *The Little Prince* matching on title and author.
