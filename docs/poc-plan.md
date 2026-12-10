# Quotato PoC: build plan

Status: draft, under review · Updated 2026-12-08 · Requirements and gates: [poc-prd.md](poc-prd.md)

Milestones run in order. Each has an appetite in focused hours (from the design doc's day estimates at about 6 hours a day), small tasks, and an exit test that can fail. Past 2× a milestone's appetite, stop and write a re-scope note in `docs/decisions/` before going on (D1).

| # | Milestone | Appetite | Proves |
| --- | --- | --- | --- |
| S0 | Inputs: fixtures, goldens, holdout, passages | 10 h | (makes H1, H2, H5 testable) |
| S1 | Spikes | 12 h | H3, and the unknowns under H1 and H2 |
| M0 | Skeleton | 12 h | groundwork |
| M1 | Paste-to-cite | 18 h | H1 |
| M2 | Projects and notes | 12 h | groundwork for H2, H4 |
| M3 | Reader | 24 h | H2, H3 |
| — | Checkpoint | — | go / re-scope |
| M4 | Checks | 12 h | H5 |
| M5 | Durability | 12 h | H4 |
| M6 | Done-when run | 5 h | all |
| | **Total** | **117 h** | |

## Working rules

**Commands** (set up in M0; each CI job turns on in the milestone whose target it checks)

```bash
node scripts/check-frozen.mjs   # S0 onward: fixture hashes match FROZEN
pnpm check                      # typecheck + biome + vitest, all packages
pnpm e2e                        # playwright, chromium (add --project=firefox / webkit where a task says so)
pnpm size                       # size-limit budgets, from M1
pnpm golden:cite                # 30 citation goldens, every copy mode, exact match, from M1
pnpm golden:notes               # 3 note goldens, from M2
pnpm holdout                    # checks against the frozen holdout, from M4
```

**Pinned now:** `pdfjs-dist` 6.5.438, `dompurify` 3.5.1. Everything else is pinned to an exact version in M0 and recorded in a decision record; `yjs` exactly, never a range (D10).

**Dependencies allowed without asking:** typescript, svelte, svelte-check, @sveltejs/kit, @sveltejs/adapter-static, vite, vitest, @playwright/test, @biomejs/biome, size-limit, yjs, y-indexeddb, citeproc, @citation-js/core, @citation-js/plugin-doi, @citation-js/plugin-isbn, dompurify, fflate, pdfjs-dist, ajv.

**Boundaries**

- Always: run `pnpm check` before each commit; one logical chunk per commit; update the decision record when a spike or a gate changes a decision.
- Ask first: any dependency not listed above; any change to the `.quotato` layout; touching a golden or a holdout label after it's frozen.
- Never: edit a golden or a holdout label to make a test pass; hit the network in unit tests; run PDF.js on the app origin; use `{@html}` outside `SafeCitationHtml`; commit a fixture PDF without a licence line.

## S0 Inputs (10 h)

Everything the gates compare against exists and is frozen before the code that it judges.

1. **Fixture PDFs.** Six in `packages/fixtures/pdfs/`, each with a line in `LICENSES.md`:
   - a two-column paper with hyphenated line breaks (arXiv, CC BY)
   - two single-column born-digital papers (arXiv, CC BY)
   - a public-domain scan with a text layer
   - a book-length OCR scan
   - a public-domain magazine

   None of them shows a ligature glyph in `pdftotext` output, and S1d checks what PDF.js reports.
2. **Citation goldens.** 30 cases in `packages/fixtures/golden/`. Each has an input CSL-JSON and, as both HTML and plain text, the expected:
   - MLA 9 works-cited entry
   - MLA in-text citation with a locator
   - Chicago 17 full note, short note and bibliography entry

   The expected text comes from the free official examples (D15) and cites the page URL and section; anything derived from a stated rule rather than copied from an example is marked as derived. At least 10 inputs are raw recorded lookup responses (step 4) rather than hand-made CSL-JSON, so the lookup → normalize → render path is judged too. The inputs cover book, chapter, journal article with DOI, database article, web page, newspaper, interview, and names with particles, organizations and single names.
3. **Note goldens.** Three notes, each a real passage from a fixture PDF with its page. They hold the expected MLA copy (quote + in-text) and the Chicago copy (quote + full note), as HTML and as text.
4. **Recorded lookups.** 15 responses in `packages/fixtures/recorded/`: 10 DOIs (Crossref and DataCite, plus mEDRA if one turns up) and 5 ISBNs. Each file stores the request URL, headers and response.
5. **Checks holdout.**
   - Find at least 3 real bibliographies online, such as NHD sample papers and library guides, and record each one's URL.
   - Transcribe each entry into CSL-JSON as written, keeping the mistakes (JSTOR as the publisher stays JSTOR).
   - Label each entry with the codes it should raise.
   - Add at least 40 clean entries from published style examples, for the false-flag rate.
   - Finished bibliographies hold almost no mistakes, so recall gets frozen fixtures, one per code: Q001 and Q003 make one change to a real entry (a field removed, a database moved into publisher or author); Q002 has notes without locators; Q009 has source lists with real duplicates (same DOI pasted twice, same book by ISBN-10 and ISBN-13). Each fixture also holds real look-alikes that must stay quiet.
   - Keep any copied text to bibliographic data.
6. **Anchoring passages.** For each fixture PDF, pick 20 passages with a different extractor (`pdftotext` from poppler), not with Quotato's pipeline, and freeze each expected quote with its physical page. Two-column and hyphenated pages are included. A passage that later can't be found in the PDF.js text layer gets swapped before M3 starts, and the swap is logged.
7. **Contact address** for Crossref's `mailto`: a project address, set in config, never a personal one.
8. **Freeze.** `scripts/check-frozen.mjs` hashes goldens, holdout, fixtures and passages against `packages/fixtures/FROZEN`. It is a plain Node script, since the test runner arrives in M0.

**Exit:** a checked-in `packages/fixtures/README.md` lists every input with its source; `node scripts/check-frozen.mjs` passes, and fails after a one-byte edit to any frozen file.

## S1 Spikes (12 h)

Each spike writes `docs/decisions/NNNN-<name>.md` with the numbers it found and the decision they lead to. Spike code is throwaway.

- **S1a Bundles.** Build `cite.worker` with citeproc plus precompiled MLA and Chicago styles and the `en-US` locale, minified. Build `lookup.worker` with Citation.js core and the DOI and ISBN plugins. Report the gzip size of each. Pass: `cite.worker` < 250 kB. Set the `lookup.worker` budget from the number.
- **S1b Lookups from the shipping path.**
  - Build `lookup.worker` and serve the static build over local HTTPS, under the planned CSP.
  - From that build, resolve the 10 DOIs and 5 ISBNs live: a Crossref DOI, a DOI that redirects to DataCite, and an ISBN at minimum.
  - Record every redirect host (CSP checks each hop) and which responses carry CORS headers.
  - Check that `api.crossref.org/works/{doi}/transform` with an `Accept` header and `mailto` works cross-origin.
  - Carry three raw responses through normalization and rendering, and compare the results to goldens.

  Pass: all 15 resolve; the three citations match; the final `connect-src` list is written down.
- **S1c Styles.** Pin the CSL styles repo commit. Precompile the styles and locale to citeproc's JSON form. Render 5 golden cases in a worker. Pass: the 5 match, or each mismatch is traced to the style (it becomes a patch, D3) or to our input.
- **S1d Canonical text.** Run extractor v1 (pinned PDF.js, `getTextContent({ disableNormalization: true, includeMarkedContent: true })`, self-hosted CMaps, fonts and wasm; NFKC; `hasEOL` → `\n`; empty items dropped) on the 6 fixtures in Chrome, Firefox and WebKit. Pass: the per-page hashes are identical across all three browsers and across two runs. If they differ, H2 is at risk before any reader code exists: record which pages differ and why.
- **S1e Opaque-origin reader.** These are assumptions to test, not facts:
  - `<iframe sandbox="allow-scripts" src="/reader/">` gives the reader an opaque origin. The reader's script refuses to run unless `self.origin === 'null'`.
  - The reader bundle is a classic (IIFE) script, since a module script from an opaque origin needs CORS.
  - The app fetches the PDF.js worker, CMaps, standard fonts and wasm same-origin and transfers them over the `MessageChannel`. The reader starts the worker from a blob URL and serves the rest through custom PDF.js factories (`useWorkerFetch: false`). If that works, the static host needs no per-path headers.
  - The reader's own CSP comes in its document, not inherited. Check whether `'self'` matches anything in an opaque-origin document.
  - PDF.js quietly falls back to an in-thread "fake worker" when the real one fails. The spike asserts that a real worker started.
  - Use fixtures that need each transferred asset: a CJK PDF for CMaps, one with a non-embedded standard font, and one with a JPEG 2000 image for wasm. Each must render and extract text.
  - Run the built reader under its final CSP, in Chrome, Firefox and WebKit (Playwright), then once in real Safari.

  Measure the app's responsiveness while the reader opens a 300-page PDF. The Long Tasks API is Chromium-only, so use a timer-drift probe that works in all three browsers: a 50 ms `setTimeout` loop on the app's main thread, recording the worst lateness. Pass: in all three browsers the handshake, every asset, render and a selection round-trip work on a real worker, and the worst lateness is under 200 ms. Fail: fall back to a separate domain (H3).
- **S1f Clipboard.** Write a `ClipboardItem` whose blobs are promises resolved by a worker, called synchronously in the click handler. Pass: rich and plain paste work in Chrome, and in real Safari (manual).

**Exit:** six decision records exist and the PRD's open questions each have an answer or a changed plan.

## M0 Skeleton (12 h)

1. **Workspace.**
   - pnpm workspaces: `packages/core`, `packages/fixtures`, `apps/web` (SvelteKit with `adapter-static`), `apps/reader` (Vite IIFE build into `apps/web/static/reader/`).
   - TS strict, Biome, Vitest, Playwright, size-limit.
   - GitHub Actions running `check-frozen`, `pnpm check` and `pnpm e2e`. Later jobs turn on in their milestones.

   Done: CI green; `pnpm --filter web build` produces a static site.
2. **Decision records.** Record D1–D15 from the PRD, plus the S1 results. Done: the files exist.
3. **Errors and strings.** `core/errors.ts` (`Result<T, QError>`, codes `R0xx`, `F0xx`, `A0xx`); `apps/web/src/lib/strings.ts`. Done: `pnpm check`.
4. **Model.**
   - Types and the JSON Schema for Project, Source, Note, BlobRef and Selector. The questions map exists but has no logic in the PoC.
   - Yjs bindings: create every record with its nested `Y.Map` / `Y.Text` in one transaction; never overwrite a key that holds a Y type; tombstone deletes; upcast on read only.
   - Lists sort by UUIDv7 id; no fractional indexing (D12).

   Done: two-doc tests pass:
   - concurrent edits to different CSL fields both survive
   - a concurrent upcast writes nothing
   - a delete concurrent with an edit keeps both
5. **Storage.**
   - The Web Lock holder attaches y-indexeddb. Other tabs load a one-shot snapshot read-only and offer to take over (R9).
   - Stores `blobs` and `pagetext`, keyed `projectId:sha256…`; blobs are written before their Y reference.
   - `QuotaExceededError` shows a message.

   Done: Playwright: a source survives reload; two-tab test, including taking over during an IndexedDB write. If the takeover test loses data, the old tab must hand off: stop writing, finish persisting, then release the lock, with the new tab acquiring normally instead of stealing.

**Exit:** `pnpm check && pnpm e2e` green.

## M1 Paste-to-cite (18 h)

1. **Detect.** DOI regex and doi.org URLs; ISBN-10 / ISBN-13 with checksum. Done: table tests, including bad checksums and DOIs with trailing punctuation.
2. **Lookups in `lookup.worker`.** Crossref direct (D8), with doi.org content negotiation as the fallback; Open Library through plugin-isbn. `fetch` is injected so tests replay `recorded/`. Pending → done / failed, retried on `online` and at start. Requests carry only `Accept` (D17). Record one live mEDRA DOI; if it resolves through `data.medra.org` in the browser worker under the CSP, add that host and update decision 0002. Done: replayed tests for all 19 recordings, plus offline and 404 cases.
3. **Ingest.**
   - The sanitizer tokenizes and keeps citeproc's subset; MathML → text.
   - Normalize names (person / organization / single, particles) and dates (ranges, circa, season, n.d.). Titles stay as returned (PRD rabbit holes).
   - Crossref's CSL-JSON isn't strict CSL, from either `/transform` or doi.org: it sends Crossref types (`journal-article`, `book-chapter`, `monograph`, `edited-book`) and organization authors as `name`. Map types to CSL and `name` to `literal` (seen in the S0 recordings).
   - Input shapes from decision 0003: `genre` and `medium` lowercase; an interview's place in `archive-place`; a database in `archive` with its accession number in `archive_location`. A web page's "last modified" date goes in `available-date` (no CSL variable fits better), with the Chicago patch rendering it as "Last modified"; `issued` stays the publication date.
   - Per-field provenance; a `typed` field is never overwritten; merge priority as in the design.

   Done: the hostile corpus test (R4); a provenance test.
4. **`cite.worker`.**
   - Precompiled style JSON with the vendored style patches applied at build (D3).
   - `updateItems(allIds)` on load and on change; explicit positions for Chicago Full / Short.
   - `html` + `text` output, with style spans → `csl-*` classes, returned as strings.
   - The steps CSL can't do (D16): drop an organization author that is also the publisher from a copy of the MLA input before rendering; after rendering, MLA university-press shortening and URL-scheme removal on plain URLs only. Unit tests show DOI URLs, link targets and title text come through unchanged.
   - DOMPurify runs on the main thread, since it needs a DOM and workers have none. That happens inside the `SafeCitationHtml` component for display, and in the copy path for the clipboard.

   Done: `pnpm golden:cite`.
5. **Quick cite page** (D11). Paste → pending source → filled citation. Done: Playwright paste flow with replayed responses; paste → citation < 150 ms, measured over 20 runs and reported as a median and p95.
6. **Copy.** Per S1f: MLA entry + in-text; Chicago note with Full / Short (Full the first time). Done: the bytes handed to `ClipboardItem` equal the goldens for every mode; Playwright pastes into a contenteditable and checks italics survive.
7. **Dedup** (R5). Done: unit + Playwright.

**Exit:** all 35 frozen citation goldens match in every mode they hold, exact HTML and plain text; the 11 recorded-input cases replay through lookup → ingest → render; the paste-to-citation timing; `pnpm size` passes.

## M2 Projects and notes (12 h)

1. **Projects.** Project list, create, open; source list with lookup state. Home shows "Open a backup" next to "New project" (R15; the button is wired up in M5).
2. **Save as project** (D11). Move Quick cite's sources into a new project. Done: a source moved while its lookup is pending appears once in the new project, and the lookup result lands there.
3. **Manual forms** for book, journal article and interview (author = interviewee, interviewer = student). A failed lookup offers "Edit manually", prefilled (R1). Done: each case's CSL-JSON renders to its golden; a replayed 404 leads to the prefilled form.
4. **Attach a PDF.** SHA-256 via `crypto.subtle.digest`; write the blob, then the `BlobRef`. Done: reload keeps the file; the same file attached twice is stored once.
5. **Notes.**
   - Per-source list (Unsorted), with a typed note and an optional locator.
   - Copy a note with its citation.
   - Delete as a tombstone.

   Done: `pnpm golden:notes`, with the 3 notes entered as typed notes, matches byte for byte.

**Exit:** `pnpm check && pnpm e2e` green.

## M3 Reader (24 h)

1. **Frame and channel** as decision 0005 built them: the PDF.js worker also as a classic IIFE, handed over with `workerPort`; assets through the one `BinaryDataFactory`, with `useSystemFonts: false`; reader CSP with `worker-src blob:` and `'wasm-unsafe-eval'`; the static host sends only `frame-ancestors 'self'` as a header. Transfer one `MessageChannel` port; check `event.origin` and `event.source` once. Message types, each schema-checked (integers in range, quote ≤ 5,000 characters):
   - app → reader: PDF bytes and assets, stored page text, stored selectors to draw
   - reader → app: page text on first open, selections

   The app checks each selection's quote against its stored page text before saving.
2. **Extractor v1b** (decision 0004: an empty item with `hasEOL` still adds `\n`). On first open, extract and store `pagetext` tagged with the extractor. With no CMaps available, store nothing and disable capture.
3. **Live hash check.** On every open, hash the live text against the stored text. A mismatch disables capture for that file with a message (no alignment map in the PoC).
4. **Capture.** Selection → `textDivs` index → normalization map → canonical offsets, clamped to one page. Selectors: Page (with the extractor), TextPosition, TextQuote (32-character prefix and suffix). The quote is the canonical text. The page locator is the physical page plus the file's `pageOffset`, confirmed once per file.
5. **Re-render** stored highlights by position. Pages and text layers render only when near the viewport: S1e's all-pages worst case passed at 4x CPU throttling (117 ms) but hit 218 ms at 6x (decision 0005). Done: the 288-page lateness probe stays under 200 ms at 6x throttling in Chromium.
6. **Anchoring harness.** It must not reuse the app's offset mapping, or a shared bug would pass.
   - Before M3 starts, swap passages a003, a068 and a087 (pdftotext and PDF.js disagree on their text, decision 0004) and log the swap in `passages.json`. Matching treats a line end as a space and accepts a line-end hyphen both joined and kept (a008).
   - For each of the 120 frozen passages (S0 step 6), find the words in the rendered text layer by DOM text search.
   - Select them with a real DOM `Range` in the iframe, and capture.
   - Assert the captured quote and page equal the frozen ones.
   - Reload. Assert the drawn highlight's rectangles cover the text-layer spans of those words.
   - Repeat in Firefox and WebKit.

   Done: the H2 gate, reported as hits / total per fixture and per browser. Disabled capture and missing overlays count as misses.

**Exit:** the checkpoint below.

## Checkpoint (end of M3)

The checkpoint is M3's exit decision. No threshold changes here (D13).

- **Pass:** M1's goldens are green, and the H2 and H3 gates pass at their PRD thresholds.
- **H2 between 95% and 99%:** find the cause of each miss, fix, rerun.
- **H2 or H3 at its kill line:**
  - Switch to that hypothesis's fallback.
  - Amend the PRD's claim in writing.
  - Rerun the gate before M4.
- **Over appetite:** write the re-scope note (D1). Cutting work is allowed; lowering a gate isn't.

## M4 Checks (12 h)

1. **Engine.**
   - `Check`, `Finding` and `CheckContext` as in the design doc.
   - Checks are pure functions over a read-only snapshot.
   - A fix is a patch applied as one transaction, with origin `checkfix`.
2. **Field expectations.** A hand-written table of fields per UI kind for MLA 9 and Chicago 17 that cites the golden sources (D15).
3. **The checks.** Q001, Q002, Q003 (with the known-platforms list), Q009 (same DOI / ISBN / normalized URL).
4. **Dismissal** with a fingerprint (R11).
5. **Findings inline** on Quick cite and the source list: icon + words; plain student wording from the concept doc.
6. **`pnpm holdout`.**
   - For each code, print true positives, false negatives and false flags, with recall and its Wilson 95% interval.
   - Gate recall for each code on its frozen fixture from S0 step 5. Also print recall on the real holdout's few labelled mistakes, without gating it.
   - Gate the false-flag rate across all four checks together, on the holdout's clean entries plus the fixtures' quiet cases.

**Exit:** the H5 gate as the PRD states it.

## M5 Durability (12 h)

1. **Export worker.** Writes `manifest.json`, `doc.yjs` (`encodeStateAsUpdateV2`), `blobs/` stored uncompressed, `pagetext/`, `export.csl.json`, `notes.json` and `README.txt`. Before the download starts, run the real importer (step 2) on the in-memory zip.
2. **Import worker.**
   - Streaming unzip with the caps counted on decompressed bytes.
   - Entry allowlist: the design's list, plus `export.csl.json`, `notes.json` and `README.txt`, which are accepted and skipped. Reject encryption, ZIP64, duplicate names, `..` and absolute paths.
   - Recompute every hash and size.
   - `applyUpdateV2` into a fresh doc under a 10-second watchdog; reject if `pendingStructs` or `pendingDs` is set.
   - A structural walk, then the JSON Schema, then the CSL markup rule (R4), all before the project is published.
3. **Restore and Open as copy.** Restore only when the project id is absent. Open as copy re-keys the project, blobs and page text. Wire "Open a backup" on home (R15).
4. **Badge and `persist()`.** States and rules from R14; call `persist()` on first save and record the result. Done: unit tests for edits after a backup, a denied `persist()`, and a quota error.
5. **Equality check.** A test helper compares two projects on:
   - state vector and delete set
   - every decoded record
   - blob and page-text hashes

   The fixture includes an edited field and a deleted note.
6. **Hostile and boundary corpus.**
   - Must be rejected: corrupt, bomb, traversal, missing-dependency, and structurally valid with disallowed CSL markup.
   - Must pass: valid files at the decompressed-size cap and the ratio cap.

**Exit:** a backup restored in a fresh browser context passes the equality check; every hostile zip is rejected with an `F0xx` code; the boundary files import.

## M6 Done-when run (5 h)

1. Playwright runs the PRD's one flow end to end in Chromium, then Firefox and WebKit. The download from the first browser context is restored through "Open a backup" in a new, empty context.
2. Manual: one run on a real Chromebook. In real Safari (Playwright's WebKit isn't Safari):
   - highlight in a PDF
   - back up
   - clear site data
   - restore through "Open a backup"
   - check clipboard activation and the At risk badge
3. Write `docs/poc-result.md`: each hypothesis with its numbers, pass or fail, and the v1 go / no-go.

## Review log

Codex (gpt-6.2-sol, effort high) critiqued v1 of this plan and the PRD on 2026-12-08: 20 findings, 19 taken, 1 taken in part. The record is in `.runs/2026-12-08-poc-prd/decisions.md` (not committed).

2026-12-09: the S0 holdout came back almost clean (151 entries, 1 × Q001, 0 × Q003), so H5 recall moved to frozen fixtures for all four codes; the holdout gates false flags (PRD H5, D4). The gate's numbers didn't change.

2026-12-09: S1c tripped H1's kill line (8 NHD-only style patches); kept a style fork (PRD D16). S1b fixed `connect-src` (D17). Codex (medium effort) checked both: 8 findings, 7 taken, 1 declined (manual-form timing: nothing ships between milestones). Record in `.runs/2026-12-09-s1-decisions/`.

2026-12-09: M0 found that a reload right after an edit dropped it (y-indexeddb doesn't await its writes, and navigation aborts an uncommitted IndexedDB transaction). The writer now counts uncommitted writes, shows Saving… / Saved, and asks before unload while one is pending; the e2e tests reload after Saved.

2026-12-09: M1 done. 115/115 golden modes (HTML and text); 11 of 11 recorded cases pass lookup → ingest → render → copy in Chromium; paste to citation 34–39 ms median, p95 under 55 ms, over 3 runs of 20. Re-froze `rec-kirk-editor-only`: its golden dropped the subtitle "A Documentary Reader" that its own rule N3 adds (Crossref sends it; the book's title has it); title, title-short and the three full-title modes now carry it.

2026-12-09: M2 done. `pnpm check` (323 unit tests) and `pnpm e2e` (29 tests, twice) green; `golden:notes` 3/3 in core and again through the app's copy path. Manual forms: every book, journal article and interview golden (12 cases, 31 modes) renders from the fields a student would type; the short title is the main title before the colon (citeproc doesn't derive one). Found on the way: citeproc kept an edited item's old fields, so the citer now empties its registry before each `setItems`; the sanitizer allows `<p>` for a copied Chicago note. Paste to citation measured 14 ms median today, against 34 ms in M1; the M1 page measures the same 14 ms on the same machine now, so the difference is machine load, not M2. Found on the way: the sanitizer now drops unknown tags and keeps their text (JATS `<scp>` showed as literal text); the citer unescapes stored `&amp;` before citeproc (plain-text copies showed `&amp;`); a lazy worker that fails to load offline now fails its requests instead of hanging the retry; ISBNs are looked up and stored as pasted, compared as ISBN-13. `data.medra.org` joined `connect-src` (D17).

2026-12-09: M3 done (decision 0009). H2 120/120 in Chromium, Firefox and WebKit (each fixture 20/20, stored page text identical across the three), rechecked by planting two reader bugs, both caught at 0/120. H3: 288-page lateness at 6x in Chromium 56–98 ms over 6 runs (bar 200 ms); the real-Safari rerun from 0005 is still open. M1 goldens 115/115, notes 3/3. Found on the way: WebKit private storage refuses Blobs in IndexedDB, so file bytes are now stored as an ArrayBuffer (attaching had been failing in Safari private windows since M2). M4 started early, in parallel, with the user's approval.

2026-12-09: M4 done, run in parallel with M3 (the main session records the out-of-order decision). H5 passes on the first run, before any tuning: recall 14/14 Q001 (Wilson 95% 78.5–100%), 4/4 Q002 (51.0–100%), 12/12 Q003 (75.7–100%), 4/4 Q009 (51.0–100%); false flags on 3 of 178 clean entries (150 holdout, 28 fixture quiet cases), 1.7% (0.6–4.8%) against the 5% gate; the real holdout's one labelled Q001 is found. Removing any one check fails the gate. The 3 false flags are known and left in: two Shang chapters cross-reference a book elsewhere in the list (MLA allows it; Q001 can't see it), and two translations of *The Little Prince* match on title and author (Q009). Q009 also matches title + first author, beyond the plan's DOI / ISBN / URL: the frozen fixture needs it for a typed book and for a DOI whose ingest drops Crossref's ISBNs. The design's `fieldExpectation(kind, style, field)` became a list of needs per type, since it can't say "pages, unless a DOI or URL". Finding words live in `strings.ts`, not in core. Q002 also flags web-page quotes; the fixture leaves that product decision open. Only Q003 has an automatic fix. `pnpm check` 351 tests; e2e 32 tests twice, run without the two timing tests (paste timing and the M3 lateness probe).

2026-12-09: M5 done (decision 0010). H4 passes in Chromium, Firefox and WebKit: a backup restored in an empty context has an equal state vector, delete set, records (edited field and tombstone included) and file and page-text hashes, and every live highlight covers its words; a second open makes a copy. Every hostile zip is rejected with its F0xx code; files at the 300 MB, 5,000-entry and 20:1 caps import and one over fails. Eight planted bugs were all caught. Real-Safari At risk check and a clean timing rerun still open.

2026-12-09: M6 automated part done. `e2e/flow.test.ts` runs the PRD's done-when flow end to end in Chromium, Firefox and WebKit (16 to 21 s each); two planted bugs fail it. WebKit's replay follows recorded redirects itself (Playwright's WebKit can't fulfill a 3xx). `docs/poc-result.md` is drafted with a go verdict pending real Safari, a Chromebook run and a quiet-machine timing rerun.

2026-12-09: timing rerun after M5, the timing project alone (load average 3.2): paste to citation 15.0 ms median, 17.9 ms p95 over 20 runs (bar 150 ms); lateness at 6x 57, 99 and 72 ms (bar 200 ms). The 120 ms after M4 was machine load. Real Safari and a Chromebook run are what's left.

2026-12-09: Codex reviewed M5 and M6 in two rounds (record in `.runs/2026-12-09-m5-m6-review/decisions.md`, not committed): 20 findings, 19 fixed, 1 declined (pre-M5 projects with raw manual text: the PoC has no users). The serious ones: a failed IndexedDB open hung a restore with its lock held (y-indexeddb's whenSynced never settles), a hostile file's malformed CSL names imported and broke Edit, a title with italics across its colon made a project impossible to back up, and a worker throw left Back up waiting forever. `pnpm check` 381 tests; e2e 50 in three engines.
