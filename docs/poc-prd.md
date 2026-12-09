# Quotato PoC: PRD

Status: draft, under review · Owner: Alan Bagel · Updated 2026-12-08

- Product (what and why): [Quotato: Concept & v1](https://claude.ai/artifact/MepzpR2qPuBdYmGfi5ZRiF)
- Technical design (how): Quotato: Technical Design (PoC → v1), Dec 8, 2026
- Build plan (order, tasks, checks): [poc-plan.md](poc-plan.md)

This doc says what the PoC must prove and how we'll know. The design doc stays the source of truth for data model, file format and algorithms; where this PRD changes it, the change is in [Decisions](#decisions).

## TL;DR

Quotato lives or dies on four things: citations that match the style guides students are graded against, highlights that land back on the same words, projects that survive a wiped browser, and checks that catch real mistakes without nagging. The PoC builds just enough of the app to prove each one with a test that can fail. No server, no questions UI, no PWA. When every gate is green, v1 starts. When one hits its kill line, the design changes before more code gets written.

## Problem

A student pulls a quote from page 112 of a JSTOR PDF into a Google Doc. Two weeks later they type the citation by hand: JSTOR as the publisher, the page from memory, the title in whatever case they remember. The teacher takes points off, and the student can't find the spot again to check. Free tools (ZoteroBib, MyBib) stop at the citation; the tool with notes and outlines (NoodleTools) is dated and mostly paid. Quotato's bet is to capture once, from the source itself, so the quote, the page and the metadata never pass through the student's typing.

## Hypotheses

Each hypothesis has one gate (the test that proves it) and one kill line (the result that means the design is wrong, not just unfinished).

| ID | We believe | Proven when | Kill line → what changes |
| --- | --- | --- | --- |
| H1 Citations | citeproc-js with pinned CSL styles, fed CSL-JSON from DOI / ISBN lookups or the manual form, produces MLA 9 and Chicago 17 (full and short notes) that match the free official examples: the MLA Style Center for MLA, NHD's Annotated Bibliography Booklet for Chicago (D14, D15) | 30 / 30 golden cases match exactly; any style fix is a tracked patch on the vendored style | More than 5 cases need patches upstream won't take → decide between keeping a style fork and narrowing the claim to "matches CSL style X" |
| H2 Anchoring | Storing canonical page text per (blob, extractor) means a highlight comes back on the same page and offsets on the pinned PDF.js, across reloads and browsers | ≥ 100 highlights across 6 fixture PDFs, selected through the real text layer against expected quotes frozen before the reader exists: ≥ 99% capture the expected quote and page, and after reload the drawn highlight covers those words, in Chromium, Firefox and WebKit. Disabled capture and missing overlays count as misses | 95–99%: find the cause of each miss, fix, rerun. Below 95%, or page text differs between browsers → drop the canonical-text layer; anchor by TextQuote search only and accept re-anchoring |
| H3 Reader isolation | PDF.js runs in an opaque-origin sandboxed iframe served from the app's own host, in Chrome, Safari and Firefox, without blocking the app | Spike S1e passes in all three | Fails in any browser → separate registrable domain, as the design doc first planned |
| H4 Durability | A `.quotato` backup restores a project exactly after site data is cleared | Restored in a fresh browser context from the downloaded file: equal state vector and delete set, equal decoded project (every record, including an edited field and a deleted note), equal blob and page-text hashes, every highlight drawn over the same words | Any loss is a stop: nothing else moves until it's fixed |
| H5 Checks | Four deterministic checks catch real mistakes and stay quiet on correct entries | Recall ≥ 90% for each of Q001, Q002, Q003 and Q009 on frozen hand-made fixtures (plan S0 step 5), and ≤ 1 false flag per 20 clean entries across all four checks together, counted on the frozen real holdout plus the fixtures' look-alikes. Published bibliographies are edited (151 entries held 1 Q001 and no Q003), so the real holdout measures false flags, not recall, and H5 says so | Fixture recall below 70% → checks leave the PoC claim and get more research in v1; the other gates still stand |

## Who and the one flow

A student, 13+, with a few DOIs, a book, an interview they ran, and a PDF. The owner isn't dogfooding this season; there's no deadline.

The PoC is done when this flow passes end to end in Playwright:

1. Paste a DOI → citation shows → copy it.
2. Save as a project. Add 10 sources by DOI / ISBN (recorded responses) and 1 interview by hand.
3. Attach a PDF to a source. Highlight 20 passages; each becomes a note with a verbatim quote and a page.
4. Copy 3 notes with their citations.
5. Back up (download). In a new, empty browser context, restore the file through "Open a backup" on the home screen.
6. Every source, note, file and highlight is back, with highlights drawn over the same words; the 3 copies still match byte for byte.

## Requirements

Every requirement has acceptance criteria a test or a named manual check can fail.

### Sources and citations

| ID | Requirement | Acceptance |
| --- | --- | --- |
| R1 | Paste a DOI or ISBN → a source appears at once (`lookup: pending`) and fills in when the lookup returns; a failed lookup offers "Edit manually", prefilled with the identifier and any fields parsed | Offline paste creates a pending source; going online fills it without a reload; with recorded responses, paste → rendered citation < 150 ms; a 404 leads to the prefilled form |
| R2 | Manual form for book, journal article, and interview (student as interviewer) | Each case's CSL-JSON renders to its golden |
| R3 | Copy a citation as rich HTML + plain text: MLA works-cited entry and in-text citation; Chicago note with a Full / Short toggle (Full the first time a source is copied) | For every copy mode (MLA entry, MLA in-text with a locator, Chicago Full, Chicago Short) the app's HTML and text bytes equal frozen goldens before the clipboard write; pasting into a contenteditable keeps italics; Safari keeps user activation (manual check, once) |
| R4 | Every CSL string keeps only citeproc's markup subset; everything else is escaped at ingest and again on import; `cite.worker` returns strings and the main thread runs DOMPurify on them before display or clipboard (DOMPurify needs a DOM, which workers lack) | Hostile corpus (`<img onerror>`, `<svg>`, entity tricks, MathML): nothing outside the allowlist survives, in storage, in an imported file, or in the DOM |
| R5 | Same DOI / ISBN pasted twice opens the existing source | Unit test on dedup; Playwright paste-twice test |

### Projects, notes and the reader

| ID | Requirement | Acceptance |
| --- | --- | --- |
| R6 | Create, list and open projects; source list per project; attach a PDF to a source (stored by SHA-256) | Everything survives a reload |
| R7 | The reader opens an attached PDF in the sandboxed iframe; selecting text makes a note with the verbatim canonical quote and a page locator (physical page + the file's offset, confirmed once per file) | H2 gate. Messages are typed and schema-checked: app → reader sends PDF bytes and assets, stored page text, and stored selectors to draw; reader → app sends page text on first open and selections `{page, start, end, exact, prefix, suffix}`. The app checks every selection's quote against its stored page text before saving |
| R8 | Per-source note list (Unsorted only); a note can also be typed by hand with an optional locator; copy a note with its citation; delete a note (tombstone) | 3 note goldens match byte for byte; deleted notes don't show and don't export as live |
| R9 | One writer per project: the Web Lock holder writes; another tab shows "This project is open in another tab. Use it here?" and takes the lock on click | Playwright two-tab test: the non-holder never writes; taking over during a pending lookup and during an IndexedDB write loses nothing after the new tab reloads (Web Locks' steal doesn't stop the old tab's in-flight work, so this is tested, not assumed) |

### Checks

| ID | Requirement | Acceptance |
| --- | --- | --- |
| R10 | Q001 required field missing, Q002 quote with no locator, Q003 database or platform as author / publisher, Q009 duplicate source; shown inline on Quick cite and the source list, with an icon and words | H5 gate |
| R11 | Dismissing a finding stores `{fingerprint}`; it comes back when the target changes | Unit test: dismiss, edit target, finding returns |

### Durability

| ID | Requirement | Acceptance |
| --- | --- | --- |
| R12 | Back up = download a `.quotato` built in a worker and verified by the real importer (same caps, same checks) before the download starts | H4 gate |
| R13 | Import in a worker with the design doc's caps and allowlist, plus `export.csl.json`, `notes.json` and `README.txt` accepted and skipped; the CSL markup rule checked before publishing; Restore when the project id is absent, Open as copy otherwise | Round-trip test; valid files at the size and ratio caps pass; corrupt, bomb, traversal, missing-dependency and bad-markup zips are rejected |
| R14 | Badge: Device only, Backed up, At risk; `navigator.storage.persist()` on first save. Backed up = a verified download of the current snapshot started; back to Device only after 50 edits or 24 h; At risk when `persisted()` is false or a quota error happened | Unit tests on the badge state function, including edits after backup and a denied `persist()`; manual check that a Safari tab shows At risk |
| R15 | Home always shows "Open a backup" next to "New project", so a wiped browser has a way back | The done-when flow restores through it in an empty browser context |

### Quality bars

- Mouse-first: every action is reachable by click, drag or menu. Shortcuts speed things up and are never the only way.
- Findings use an icon and words, never colour alone. Usable at 200% zoom without horizontal scroll. Reduced motion respected.
- Bundles (gzip): app shell + Quick cite < 120 kB; `cite.worker` < 250 kB, measured in spike S1a.
- Browsers: latest Chrome, Safari, Firefox. ChromeOS counts as Chrome in CI; one manual run on a real Chromebook before calling the PoC done.

## Out of the PoC (no-gos)

Questions UI and colours; thesis; URL lookup and the `/meta` server; RIS / BibTeX import; NHD kinds beyond the interview; collections; APA; PWA and service worker; autosave file handles and backup folder; Docs / Word paste post-processing; fuzzy re-anchoring and the live → stored alignment map; checks in a worker; BroadcastChannel tab follow; tombstone purge; blob GC; Trusted Types enforcement; property-based tests; axe in CI; nightly 3-browser runs; Renovate; reproducible builds; merge on import.

## Rabbit holes

Named up front so the build doesn't fall in.

- **Multi-column reading order.** Selections stay on one page and follow PDF.js order. One two-column fixture shows how bad it is; fixing it is v1.
- **Title case.** The PoC stores titles as the lookup returns them. Sentence-case normalization and the proper-noun queue are v1. Goldens built from lookups use the returned case.
- **Chicago edge cases.** Only the 30 goldens count. A case outside them that looks wrong goes in an issue, not the PoC.
- **Page-text mismatch.** With one pinned extractor the live text should always hash-match the stored text. If it doesn't, capture is disabled for that file with a message and the gate counts it; no alignment map in the PoC.

## Decisions

From the 2026-12-08 review of the design doc. Each becomes a decision record in `docs/decisions/` during M0.

| ID | Decision | Why |
| --- | --- | --- |
| D1 | No deadline, no dates. Milestones are ordered, each with an appetite in focused hours; the whole PoC's appetite is 117 focused hours. Past 2× a milestone's appetite, or past the whole appetite, stop and write a re-scope note before continuing | The owner is building it because they want it to exist, not for this season; a PoC with no exit rule drifts |
| D2 | Reader = opaque-origin sandboxed iframe on the app's host; a separate domain is the fallback (H3) | No second domain to buy, host or get past school filters; no third-party storage partitioning, since the reader keeps no storage |
| D3 | The golden source beats the CSL style: fixes live in a tracked patch on the vendored style, each with an upstream issue | Students are graded against the guide, not the style file |
| D4 | Checks holdout = real published bibliographies found online (NHD sample papers, MLA sample essays), labelled by hand and frozen before the checks are written; it gates false flags. Recall gates on frozen fixtures that each make one change to a real entry (changed 2026-12-09) | Mutations only test the mistakes we thought of, so they never judge false flags; but edited bibliographies hold almost no mistakes, so recall can't come from them |
| D5 | Multi-tab: keep the Web Lock, cut the live follow; cut tombstone purge and blob GC from the PoC | Two writers corrupt data; a stale read-only tab or a month of tombstones doesn't |
| D6 | Mouse-first for students; keyboard shortcuts are accelerators | Students click; keyboard-first was the wrong default for this audience |
| D7 | The checkpoint sits at the end of M3 | The design doc's "day 10" fell inside M3 |
| D8 | Crossref DOIs go to `api.crossref.org/works/{doi}/transform` with `Accept: application/vnd.citationstyles.csl+json` and `mailto`; any DOI Crossref doesn't have falls back to doi.org content negotiation | The design's URL omitted the content type; `plugin-doi` sends no mailto |
| D9 | Lookups (Citation.js and its plugins) run in their own lazily loaded `lookup.worker`; `cite.worker` holds only citeproc, styles and the locale | citeproc's unminified npm build alone is 192 kB gzip, so both won't fit 250 kB |
| D10 | Pin `yjs` to an exact version and keep the missing-dependency import test | Import relies on `pendingStructs` / `pendingDs`, which are internal |
| D11 | Quick cite writes to an auto-created "Quick cite" project; "Save as project" (built in M2, with project creation) moves its sources into a real one | Every source needs a Y.Doc; one hidden project is simpler than an in-memory doc |
| D12 | No fractional indexing in the PoC: notes list in UUIDv7 order. `order` arrives in v1 as an additive field, upcast from the id | Nothing in the PoC reorders a list, and D5 keeps one writer |
| D13 | The checkpoint keeps every gate's threshold. A failed gate either gets fixed or the PRD's claim is amended in writing and the gate rerun; it never passes by shrinking the sample | A PoC that lowers its own bar proves nothing |
| D14 | The PoC targets Chicago 17 (`chicago-notes-bibliography-17th-edition.csl`), not 18; Chicago 18 becomes a v1 option | NHD's own guide follows the 17th edition (book entries keep the city, which 18 drops), and that guide is what NHD students and judges see |
| D15 | Goldens come from free official examples: MLA Style Center pages for MLA 9, NHD's Annotated Bibliography Booklet for Chicago 17. Each golden cites its page URL and section. Cases neither source shows (e.g. an interview in MLA) are written from the rule the source states, and marked as derived | No handbook purchase; Chicago's own quick guide now needs a subscription |
| D16 | S1c tripped H1's kill line (8 cases need NHD-only patches), so keep a style fork. One tracked patch per style; NHD-only hunks are labelled and stay local (an exception to D3's upstream issue); general fixes get upstream issues against the Style Variant Builder templates. The claim is per style: Chicago matches NHD's booklet, MLA matches the MLA sample essays. What CSL can't express runs in `cite.worker`: an organization author that is also the publisher is dropped from a copy of the MLA input before rendering; MLA's university-press shortening and URL-scheme removal (plain URLs only, never DOI links or link targets) run after rendering; each has unit tests | Students are graded against NHD's booklet; narrowing the claim would ship citations that differ from what their teachers show |
| D17 | `connect-src 'self' https://api.crossref.org https://doi.org https://data.crosscite.org https://data.medra.org https://openlibrary.org`, as S1b and M1 measured. M1 recorded a mEDRA DOI (10.1402/14000) that doi.org redirects to `data.medra.org`, blocked without it and resolved with it, so `https://data.medra.org` is in the list (decision 0002); `api.datacite.org` stays out. Lookups send only `Accept`; `mailto` goes in the query string | CSP checks every redirect hop, and an unmeasured host is a guess; any other header starts a preflight that Crossref and doi.org reject |

## Alternatives considered

| Choice | Picked | Rejected, and why |
| --- | --- | --- |
| Reader isolation | Opaque-origin sandboxed iframe, same host | Separate registrable domain: costs a domain, two-site dev, third-party storage partitioning in Safari / Brave, and a second domain for school filters to block. Kept as the H3 fallback. PDF.js on the app origin: one bad PDF owns the student's data |
| Anchoring | Canonical page text stored per (blob, extractor) + position and quote selectors | TextQuote search only: simpler, but offsets drift whenever PDF.js changes text order or normalization. It's the H2 fallback |
| Store | Yjs from day one | Plain JSON in IndexedDB until sync: cheaper now, but a student who edits on both a Chromebook and a laptop (U9, file transfer) forks the project unless import can merge, which is v1; and moving a live format to a CRDT later is a migration of every user's data. The PoC keeps the format and IDs but skips concurrency features it doesn't use (D12) |
| Citation engine | citeproc-js + CSL styles | Hand-written MLA / Chicago templates: fewer bytes, but every edge case is ours forever and APA / more styles mean starting over |
| Backup | Download a verified `.quotato` | File System Access autosave: better, but Chromium only and adds permission states; it's v1 |

## Keep vs throwaway

- **Keep:** `packages/core` (model, cite, anchor, checks, file), `packages/fixtures`, goldens, the holdout, `.quotato` format v1, decision records.
- **Throwaway is fine:** UI screens (rebuilt in v1 against the design canvas), spike code.

## Open questions

- Does `cite.worker` fit 250 kB gzip with two precompiled styles? Yes: 117 kB (decision 0001).
- Is canonical page text identical across browsers for the same pinned PDF.js? Yes: all 406 fixture pages hash the same in Chromium, Firefox and WebKit, twice, once the extractor keeps line ends from empty items (decision 0004). Not yet shown for text that needs CMaps or standard fonts.
- Can the sandboxed reader load the PDF.js worker, CMaps, standard fonts and wasm, and does parsing a large PDF freeze the app's main thread? Yes in Playwright's three browsers, on a real worker; worst app lateness 80 ms on a 288-page book (decision 0005). Real Safari and a low-end Chromebook are still unchecked.
- ISBN fallback after Open Library: none in the PoC. A failed lookup opens the manual form prefilled.
