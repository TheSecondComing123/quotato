# Quotato v1: build plan

Status: accepted 2026-12-10 at 280 h, after two Codex review rounds · Not started; the PoC's last open check (a Chromebook run) is task I0.1

- Product scope: [Quotato: Concept & v1](https://claude.ai/artifact/MepzpR2qPuBdYmGfi5ZRiF), the v1 Must and Should columns
- Screens: [ui-plan.md](ui-plan.md). This plan schedules its ten build steps and doesn't repeat them; where a milestone says "UI step N", the detail is there
- How things work: the technical design (`.runs/2026-12-08-poc-prd/evidence/design.md`), cited here as "design"
- What the PoC proved, and what it left: [poc-result.md](poc-result.md), [poc-prd.md](poc-prd.md), `docs/decisions/`

v1 ships the capture-to-bibliography loop to real students: paste or import a source, read and highlight it, file notes under questions, and export a checked bibliography that survives a wiped browser. Milestones run in order, each with an appetite in focused hours and an exit test that can fail. Past 2× a milestone's appetite, stop and write a re-scope note in `docs/decisions/` before going on (PoC D1, kept).

| # | Milestone | Appetite | Concept goal it proves |
| --- | --- | --- | --- |
| I0 | Inputs: goldens, fixtures, recordings, owner checks | 16 h | (makes the gates testable) |
| V0 | Shell: tokens, fonts, components, routes, question model | 26 h | groundwork |
| V1 | Start: Quick cite and first run | 12 h | U1, first run < 60 s |
| V2 | `/meta` server and URL paste | 22 h | U1 for web pages |
| V3 | Sources: kinds, collections, import | 30 h | U2, U3 |
| V4 | Read | 40 h | U4 |
| — | Checkpoint | — | re-estimate |
| V5 | Notes and questions | 22 h | U5, U6 |
| V6 | Bibliography, copy and export | 24 h | U6, U7 |
| V7 | Checks | 16 h | U8 |
| V8 | Durability, Home and Print | 32 h | U9, U10, U11 |
| V9 | Should items | 24 h | the Should column |
| V10 | Hardening and the release run | 16 h | v1 done-when |
| P | Pilot with outside students | owner | outcome goals |
| | **Total** | **280 h** | |

The owner asked for about 250 h. Two rounds of review added work the design already required (safe merge, autosave correctness, re-anchoring, indirect citations, backup size limits), which brings the sum to 280 h. The owner accepted 280 h on 2026-12-10. The checkpoint re-estimates the rest; any cut goes back to the owner (VD1).

## Working rules

Everything in [poc-plan.md, Working rules](poc-plan.md#working-rules) still holds: commands, pins, boundaries, `pnpm check` before each commit, frozen goldens and holdout, no network in unit tests, no PDF.js on the app origin, no `{@html}` outside `SafeCitationHtml`. Added for v1:

- Each milestone ends with its e2e test passing in Chromium, Firefox and WebKit against a production build, and, for a screen, a screenshot pass against its v2 board (ui-plan.md).
- The real-Safari script (`e2e/real-safari.mjs`) grows with the app and runs at V4, V8 and V10. It catches what Playwright can't: file-picker filters, the system clipboard, real downloads.
- Every style the app offers is in the project schema, has Q001 field tables with their frozen cases passing, and passes backup and restore before it ships (VD13).
- Every v1 spec meant for three engines is selected for Firefox and WebKit in `playwright.config.ts` (today only anchoring, backup and flow are), and CI installs all three; a run that selects fewer specs than the list fails.
- Codex reviews each milestone's commits (counterpoint recipe 1, two rounds at most) before the next one starts.

**Dependencies to approve** (not on the PoC's allowed list; each gets a line in a decision record when added):

| Package | For | Milestone |
| --- | --- | --- |
| Literata, Hanken Grotesk (OFL woff2, bundled) | Fonts (ui-plan.md, Fonts) | V0 |
| stylelint, `@axe-core/playwright` | Style gate, accessibility in CI | V0, V10 |
| `hono`, `undici` | `/meta` server | V2 |
| `@citation-js/plugin-ris`, `@citation-js/plugin-bibtex` (0.9.0) | RIS / BibTeX import | V3 |
| `approx-string-match` | Fuzzy re-anchoring (design, Re-anchor) | V4 |
| `fractional-indexing` (rocicorp, 4.0.0, CC0) | List order in Yjs | V5 |
| `fast-check` | Property tests: merge, order, convergence | V5 |

## I0 Inputs (16 h)

Made and frozen before the code they test, as in S0.

1. **Owner checks.** A Chromebook run of the PoC app flow at 1366 × 768 (closes the PoC). Read NHD's 2026–27 rule book and note which Chicago edition and which annotation rules it names (decides VD4).
2. **Goldens for the new kinds**, written the PoC way (D15: free official examples first, derived cases marked): web page, newspaper, database article, image, archival document, artifact or museum visit, video and audio with a timestamp, and a collection entry, in MLA 9 and Chicago 17. Chicago 18 for the cases its changes touch (VD4).
3. **Copy goldens:** Chicago full and short notes; an indirect quote (speaker isn't the author) in MLA, Chicago and APA, with distinct speakers and sources; an APA quote with a locator; an APA personal interview in text and absent from the reference list (design, Indirect quotes and Bibliography export). No NHD case: NHD accepts MLA or Chicago only, so an NHD project is never APA (checked in I0.1).
4. **Check fixtures** for Q004 to Q008 and Q010, one change per real entry, frozen with the labels before V7 (PoC D4). Q001 gets valid and missing-field cases for every new kind and style. The holdout's false-flag count widens to the new codes.
5. **Import fixtures:** real RIS and BibTeX exports from NoodleTools, Zotero, ZoteroBib, EBSCO, JSTOR, ProQuest and Gale, and a pasted MLA and Chicago bibliography. Each is frozen with its expected fields (authors, title, container, date, identifiers) and expected rendered citation. The database exports need a school login: owner task.
6. **URL recordings:** 15 pages through a local translation-server (news, a museum collection item, a government archive, a blog, a video page), recorded like the PoC's DOI responses so CI never calls the server.
7. **Backup fixtures:** a PoC-era `.quotato` (MLA and Chicago 17), kept so every later format change is tested against it.

Exit: `node scripts/check-frozen.mjs` covers every new file; the owner checks are written into `poc-result.md` and VD4.

## V0 Shell (26 h)

UI steps 1 to 3: tokens and fonts, base components, shell and routes. Plus:

- **Routing that survives a reload.** The UI plan's routes carry ids made in the browser (`/p/[id]/read/[source]`), and the PoC prerenders every page with `adapter-static` and no fallback, so a hard reload or a pasted link would 404 on a static host. V0 picks one: a single fallback page served for every path, or ids in the query string as the PoC does (VD14).
- **A minimal question model**: create, rename and delete questions (up to 8, each with its colour slot), file and unfile a note, the primary question. V3's "Add a quote" and V4's pens file notes under questions, so this comes before them; the board and reordering stay in V5.
- `order` arrives as an additive field on notes, sources and questions, upcast from the UUIDv7 id (PoC D12). Nothing reorders yet.
- Checks move into a worker (`checks.worker`) before the screens that show them exist.

Exit: stylelint and the contrast test fail CI when a token or rule is broken (shown by breaking one); every route renders its empty state in three engines; a hard reload and a direct open of a project URL and a reader URL work on a production build served like the chosen host; filing a note under a question survives reload and backup restore; the R9 read-only banner shows in a second tab.

## V1 Start (12 h)

UI step 4: Quick cite and first run on Start, with the timed first-run e2e (paste → copy in ≤ 10 s of app time). Plus:

- **Save guard:** the PoC's Quick cite has no unload guard while a write is pending (`poc-result.md`). Start carries the project pages' guard and their pending and failed save states.
- **Save as project waits for its write:** today it closes the new project's session and tombstones the Quick cite sources without waiting for the new project's commit (`apps/web/src/lib/projects.ts`). The originals stay until the destination commit is confirmed.
- **Offline queue** (design, Source pipeline): a source made offline stays `pending`, retries on `online` and at start, and fills in behind the student.

Exit: first-run e2e green; the PoC's R1 bar holds (paste → citation < 150 ms with recorded responses); reloading right after a paste, and moving to the new project while the save is pending, both keep the source; a Save as project whose destination write fails leaves every source in Start, and a retry moves them; a DOI pasted offline fills in after `online` fires.

## V2 `/meta` server and URL paste (22 h)

`apps/server`: one endpoint that turns a URL into CSL-JSON and returns nothing else (design, Server).

1. Measure translation-server's memory and CPU on the I0.6 pages first; the guess of 512 MB to 1 GB is untested.
2. Docker Compose: `app` (Hono on Node), translation-server and Smokescreen on an internal network; only Smokescreen reaches out. translation-server is built from a pinned upstream commit, not the Docker Hub image: that image dates from January 2025 and predates upstream's November 2026 redirect and DNS-rebinding checks (VD2). A `USER_AGENT` with a project contact, as its README asks.
3. The design's limits: 10 s total with a hard per-request kill, 5 MB counted after decoding, 3 redirects, per-IP (trusted proxy hop only, IPv6 per /64) and per-host rate limits, a bounded queue with fast 429s, CORS for the app origin only, no client IPs or full URLs in any container's logs.
4. The browser side: URL paste in Quick cite and Add source, `/meta` in `connect-src`, the translator as an `Origin` that typed fields beat. The retry queue rebuilds URL lookups from saved sources too (today it rebuilds only DOI and ISBN).
5. Deploy: the static app on a free static host, the server on one small VPS (VD12).

Exit, against the deployed stack: the I0.6 recordings round-trip; an SSRF corpus (private ranges, link-local, metadata IPs, IPv6 local, a redirect to each, a DNS-rebinding name) is refused at Smokescreen; a slow page is killed at 10 s, an oversized one at 5 MB decoded, and a burst past the queue gets 429s, after which normal requests succeed again; the per-client and per-host limits each trip on their own below queue saturation, and a spoofed `X-Forwarded-For` from outside the trusted hop changes nothing; the containers run with the configured memory, pid and log-retention settings; a URL pasted offline, then the app reopened and reconnected, fills in; a grep of every container's logs finds no client IP or full URL; the app works in full with `/meta` down, and a URL then opens the manual form.

## V3 Sources (30 h)

UI step 5: the list, side panel, Add source sheet, attach a file, and "Add a quote" for non-PDF sources, with Q002 learning the source kind and the H5 holdout rerun. Plus:

- **Every NHD kind** in the guided form, with the design's container questions (what it was found on, who published it, which archive). Known platforms are never offered as author or publisher.
- **Collections:** a parent and its child items (`collectionId` is already in the model).
- **Import:** RIS, BibTeX and CSL-JSON files, and a pasted bibliography split into a review queue that keeps each entry's original text. Imported sources run the checks once they're in.
- **Field provenance** shown where it matters: a typed field is marked as typed and gets the closest checks.
- **Q001's field tables** grow with each new kind (today they cover MLA 9 and Chicago 17 for three kinds).
- **Dedup at entry:** same DOI, ISBN or normalized URL opens the existing source.
- **Backup budget:** a backup is capped at 300 MB and verified by the importer, so attaching a file (or, in V9, a scan clip) that would push the project past it is refused up front with the size left. A project already over it (attached before the check) keeps its last good backup and says which files to remove.

Exit: each I0.2 golden renders exactly from its form in MLA 9 and Chicago 17 (Chicago 18, notes and collection export are V6's); each I0.5 export imports with every expected field and its expected citation, and a missing citation-critical field fails the test; Q001 passes its I0.4 cases for the new kinds; an attachment that would pass the cap is refused and the project still backs up; the holdout's false-flag rate stays ≤ 1 in 20.

## V4 Read (40 h)

UI step 6, starting with its performance measurement. Plus:

- **Page cursor** for print books: set "p. 112" once and notes inherit it.
- **Page confirm** (UI step 6) updates the locator of every note already captured from that file, since today a note stores its locator as a literal.
- **Keyboard capture:** select a passage, open the capture controls, file the note and return focus to the reader without a mouse (concept: keyboard for every core move; mouse stays the default, PoC D6).
- **Two-column reading order** (VD8). PDF.js keeps content-stream order and no maintained JS library fixes it. Detect columns from the text items' boxes, and resolve the drag's two endpoints in reading order, not the browser's selection range: today the reader reduces a selection to two offsets in content-stream order, which across interleaved columns takes in words outside the passage or drops words inside it. The words between the endpoints in reading order map to several separate ranges of canonical text, which today's single `TextPositionSelector` can't hold, so a capture gets an additive list of ranges (each verified against canonical text, the quote their join). Old single-range notes read unchanged.
- **Re-anchoring** (design, Re-anchor), which the PoC never needed: when the extractor version changes or a file is replaced, try the stored position, then exact search on the page, ±2 pages and the document, then a fuzzy match (`approx-string-match`, ≤ 15% edits), ties broken by prefix and suffix. A note that can't be placed says "Can't find this passage" and keeps its quote. The live → stored alignment map comes with it.

Exit: the H2 gate (≥ 99% of the 120 highlights, three engines) still passes; on a fixture whose content order interleaves its columns, a drag across the column break captures exactly a frozen passage (no missing words, no extra ones) and redraws over it after reload and after backup restore; on a PDF whose printed page labels differ from its physical pages, confirming the page fixes the copied citation of a note captured before the confirm; the keyboard-only capture e2e passes; the design's v1 anchoring gate (≥ 200 highlights under the pinned extractor, the next PDF.js minor and a perturbed normalization) reports exact, recovered and unplaced counts separately against frozen expected positions (repeated text near the passage included, so a match on the wrong occurrence counts as a failure), every unplaced note keeps its quote, and 200 notes re-anchor in < 1 s; real Safari passes the reader part of `real-safari.mjs` again.

## Checkpoint (end of V4)

Re-estimate the remaining milestones from the hours I0 to V4 really took (planned: 146 h). Write the new total into this plan. If it passes about 250 h, list the candidate cuts with their hours and give the choice to the owner: the plan never cuts scope the owner put in v1 by itself. A gate is fixed or its claim amended in writing, never passed by shrinking it (PoC D13).

**Checkpoint, 2026-12-11.** I0 to V4 took 24.5 h from the plan's acceptance (8b2e966, 2026-12-10 15:26) to the real-Safari run (3dda9ce), of which 11.2 h were active by commit gaps of 90 minutes or less. Checked a second way, from the session transcripts' timestamps (any session, gaps of 10 minutes or less): 9.9 h active. Planned: 146 h. At the same rate, V5 to V10 (134 h planned) take about 23 h wall-clock, so v1 comes to about 48 h, well under 250 h: no cuts to offer. The rate leaves out what doesn't run at agent speed: the real Chromebook by hand (V8, V10), the owner's tasks and the pilot.

One V4 exit condition is open: the anchoring gate under the next PDF.js minor. 6.5.438 (2026-11-01) is still the newest release, so the gate reruns when 6.6 ships; the live → stored alignment map (baed988) is what keeps capture on if 6.6 changes the text.

## V5 Notes and questions (22 h)

UI step 7: the board by question and by source, drag to file plus the "Move to" menu, typed notes, copy with citation. Plus:

- **Order** with `fractional-indexing`, a random jitter and the note id as the tiebreak (VD6).
- **Question rules from the design:** effective membership, the primary question falling back when its question is deleted, and colour-slot conflicts resolved the same way on every device.
- **Speaker:** a quote by someone quoted inside the source records the speaker and the original's stub (design, Indirect quotes).
- **The question ladder:** topic, questions, working thesis, final thesis, every version kept (the record a v1.1 process paper will read).

Exit: a property test with two docs and random concurrent moves, files, unfiles, question deletes and question creates converges with no lost note, the same total order, no deleted question shown as primary, and no two live questions on one colour; filing a note takes ≤ 2 actions in the e2e test (concept, product goal); Unsorted shows its count and stays a valid end state.

## V6 Bibliography, copy and export (24 h)

UI step 8: style switch, NHD annotated and split options, copy and export. Plus:

- **Chicago 18** as an option next to Chicago 17, from the official repo's `chicago-notes-bibliography.csl` (now the 18th edition), forked like the others (PoC D16). Which one an NHD project defaults to follows I0.1 (VD4).
- **Chicago note copy:** Full and Short on every copy, with Full as the default the first time a source is copied; the choice passes explicit positions to citeproc, never its automatic tracking. Quotato can't see where a note was pasted, so history only picks the default. No Ibid.
- **Indirect quotes:** MLA's `qtd. in`; Chicago's two-item cluster (the original's stub, "quoted in", the secondary source); the copy path takes more than one registered item.
- **Stale copies:** adding or editing a source can change a citation already copied (disambiguation, short titles). The app remembers what each copy gave and warns when a later render of it differs (design, Copy-out).
- **Collections in the bibliography:** the parent entry renders; children are left out of the bibliography and cited on their own in notes.
- **Annotations:** 1 to 3 sentences of editable prose, with prompts (how the source was used, why primary or secondary) that seed a draft and never paste raw.
- **Export:** HTML and plain text, RTF for Word, CSL-JSON and RIS (concept: standard exports outlive the app). Any source a style drops from the bibliography is flagged (design, empty render guard).
- **Paste test** in Google Docs on a Chromebook, and Word on the web and on the desktop (VD9).

Exit: every MLA and Chicago golden passes in every mode, Chicago 18 included, and Q001 passes its Chicago 18 cases (APA's goldens are V9's); choosing Full after an earlier Short copy gives a full note; the I0.3 MLA and Chicago indirect cases copy byte for byte; copying a citation, then adding a source that disambiguates it, shows the new output and the warning; the NHD export splits primary and secondary and groups collections; a project in each offered style backs up and restores (VD13); in the paste test, a note and a bibliography keep their italics and match their expected citations in every destination, with hanging indents recorded separately and not gated.

## V7 Checks (16 h)

The other six of the first ten checks (concept, Mistake prevention), on the V0 checks worker, with the Check panel:

| Code | Flags | Level |
| --- | --- | --- |
| Q004 | Speaker isn't the author, but the citation is direct | Fix |
| Q005 | Typed title in the wrong case for the style | Suggest |
| Q006 | Author looks malformed ("By …", all caps, site name) | Suggest |
| Q007 | Web source with no date | Suggest |
| Q008 | URL used where a DOI exists | Suggest |
| Q010 | Primary or secondary not set (NHD projects) | Fix |

Quiet while capturing; a full run on "Check my bibliography" and at export; grouped by source; Suggest hidden until asked; never blocks export; dismissals keyed by fingerprint (design, Checks engine).

Exit: recall ≥ 90% per code on the I0.4 fixtures and ≤ 1 false flag in 20 clean entries across all ten codes on the holdout (the H5 gate, widened).

## V8 Durability, Home and Print (32 h)

UI steps 9 and 10 (Home, the backup badge, Print, the theme pass). Plus the durability work the PoC left (design, Durability):

- **Autosave to a file**, Chromium only (VD5). `showSaveFilePicker` on the first Back up; the handle kept in IndexedDB; a write after 30 s of idle following changes. Writes run one at a time: build and verify the archive, write it, `close()` to commit, `abort()` on any error. The badge moves only after a commit, and only for the edits that snapshot holds; edits made during a write, or a failed write, keep the project dirty. "Backup paused" when the permission needs a click again, with one button to resume. ChromeOS copy points students at their Google Drive folder.
- **Safari and Firefox** stay on downloads, with the reminder after 50 edits or 24 h; Safari not installed shows At risk from day one, with "Add to Dock / Home Screen".
- **Merge on import:** opening a backup of a project that's already here offers "Merge into this project" next to "Open as a copy". Under the project's lock: make and verify a backup of the current project first, show what the merge adds and removes for the student to confirm, build the merged document in a scratch doc, stage only file and page-text keys the project doesn't have, then commit the document in one write. A failure removes only the staged new keys. Restore's rollback deletes the whole database and every file, which is right for a fresh project and wrong here. U9 (Chromebook and laptop by file) depends on it.
- **PWA:** a service worker that precaches the app, workers, styles, the reader and PDF.js assets so a project opens with no network; it asks before it activates an update, is served `no-cache`, and has a tested kill-switch `sw.js`. Installed Chrome keeps the file permission without a prompt each launch.
- **Print (teacher handoff):** notes and bibliography through `window.print()` with `@page` size, margins and `break-inside`. Page numbers come from margin boxes, which only Chrome and ChromeOS draw (VD3).
- **Managed Chromebooks** (VD11): a wipe at sign-out can't be detected, so on ChromeOS the warning "This Chromebook may clear your work when you sign out" stays until the student has autosaved to a file or confirmed that a backup is in their Google Drive. A download to the device's own Downloads folder doesn't count: managed devices can clear it too (concept, Durability).

Exit:
- Autosave survives a reload and a relaunch in Chromium, and "Backup paused" resumes in one click. Edits during a write, a revoked permission and a failed `close()` each leave the badge on "Device only" and the file on disk the last good one, checked by reading the file back.
- A property test merges two edited copies of a project, attachments and deletions included, in any order, with nothing lost; a merge whose file write fails, and one whose document commit fails, each leave the current project's records, attachments and page text as they were after a reopen.
- A production build opened once online, then reopened with no network, opens a project, captures a note from an attached PDF, and checks and exports the bibliography; back online, a queued lookup fills in.
- A multi-page project with a long note and an annotated bibliography, saved to PDF in three engines and reopened, holds every note, locator and entry, legible and unclipped.
- On ChromeOS, a local download leaves the sign-out warning up.
- Owner, on a real managed Chromebook: make work, autosave it to Drive, sign out, sign back in, and restore it from Drive into the empty browser.

## V9 Should items (24 h)

1. **APA 7:** goldens from the APA Style site, its own fork, and sentence-case titles converted at entry, with every word that might be a proper noun queued for the student to confirm (VD7); Q005 then covers APA. APA copy is its own path, not Chicago's: a quote with a parenthetical and its locator, `(Original, year, as cited in Secondary, year)` for an indirect quote, and a personal interview cited in text and left out of the reference list. Q001 gets APA's field tables.
2. **Blind paraphrase:** off by default, per note; the original hidden while writing with "Peek" always allowed; overlapping phrases highlighted with names, dates and numbers left out; no score.
3. **Question suggestions and the thesis builder:** "Try a how / why version?" nudges (yes/no opener, no time or place, no how / why, 3+ "and"s); claim, reasons and significance slots with the project's required terms checked. Static templates only, never generated text.
4. **Sample NHD project and scan clips:** a sample project to explore from Start; clipping a region of a scanned page as image evidence, transcribed by the student. The crop is stored as its own referenced image blob, since `evidence.clip` holds only a page and a rectangle and the backup gathers bytes through blob references.

Exit: each item's e2e in three engines; APA goldens exact, the I0.3 APA copy cases byte for byte, and Q001's APA cases pass; an APA project backs up and restores; a scan clip and its transcription come back byte for byte after a restore in an empty browser; the blind-paraphrase overlap test ignores names, dates and numbers.

## VS Folder storage (36 h)

Decision 0018 (VD15). Before V10, so the release run checks it. Reading ships before writing, and per-project autosave stays until folder writes pass.

1. **Spike, by hand (owner):** on a real managed Chromebook, pick a folder in Google Drive, write and rewrite a 20 MB file through `createWritable` online and offline, sign out and back in, and read it back on a second device. If it fails, stop and revisit 0018.
2. **Read:** connect a folder and keep its handle; list its projects on Start beside the browser's; open a folder-only project through restore; merge every device file of an open project on open and on focus, through the importer's checks; attachments checked by hash, a missing one leaving the cached copy and an incomplete state. "Open a backup" on a folder file points at the folder.
3. **Write:** this device's doc-only file, 3 s after the last edit, by the writer tab under the file lock; attachments written and read back first; the leave guard while a write is due. Picking a folder writes every browser project, each under its writer lock. Then retire per-project autosave.
4. **Badge and copy:** the new states; Start's folder status with Connect, Reconnect and Choose another folder; "Download a copy" in the project menu; neutral badge on Safari and Firefox, with Safari's install advice saying an installed app starts empty; on ChromeOS the warning until the folder is confirmed in Drive and written; Home's backup reminder and Start's footer replaced. Web app manifest and icons, so Chromium can install.

Exit:
- e2e in Chromium with `showDirectoryPicker` faked by a directory handle over a Node temp dir (`exposeBinding`), shared by two contexts whose IndexedDB starts empty:
  - a project with a PDF, page text, a highlight and a deleted note round-trips, its summary equal to the original's;
  - a second context sees it on Start and opens it equal;
  - edits in both contexts end with both sets in each, whichever writes first;
  - a note deleted in one and edited in the other ends deleted, with the removal shown;
  - two projects with one title get two folders;
  - a missing attachment keeps the cached copy and shows incomplete;
  - leaving before a write is held by the guard;
  - a revoked permission keeps edits in the cache and writes them after one Reconnect click;
  - a rewrite after an edit doesn't touch `attachments/`.
- Firefox and WebKit, in specs added to their engine lists in `playwright.config.ts`: no folder sheet, the neutral badge, Download a copy restores equal.
- A property test: device docs edited apart and merged through their files, in any order, hold every update.
- Owner, on the real Chromebook: make work with a PDF and a highlight in a Drive folder, sign out, sign in on a second Chromebook, connect the same folder, and open the PDF and highlight there.

## V10 Hardening and the release run (16 h)

Last, so it checks everything the owner put in v1.

- **Trusted Types enforced:** all three engines now enforce `require-trusted-types-for` (Chrome 83, Firefox 148, Safari 26), and Svelte 5.51+ routes its own `innerHTML` through `svelte-trusted-html`. Report-only first; check that a meta-tag CSP carries the directive on the static build, else set it at the host for app documents only: the reader keeps its own policy, since a site-wide app policy once blocked its blob worker and hung PDF open (decision 0005) (VD10).
- axe in CI on every route; the 3-browser e2e nightly; fuzzing for metadata parsing and RIS / BibTeX import; `size-limit` budgets rechecked.
- The v1 done-when run below, in three engines, real Safari and a real Chromebook.

Exit: the v1 done-when test; zero axe violations at WCAG 2.2 AA; on the deployed build, the app enforces Trusted Types and the reader still opens a PDF on its real worker.

## v1 done when

From the concept doc, with the PoC's way of proving it:

1. All product goals pass in CI: DOI or ISBN → source < 1 s p95 with recorded responses; highlight → note in ≤ 2 actions; no style field accepts italics or case markup; NHD export in MLA or Chicago with the primary / secondary split and annotations.
2. One Playwright test, in Chromium, Firefox and WebKit: set up a project → add sources by DOI, ISBN, URL, import and hand → highlight → file under questions → check → export, and back up → restore with an equal state.
3. The V8 offline test passes on the release build.
4. The same flow in real Safari (`real-safari.mjs`) and by hand on a real Chromebook.
5. P: ≥ 3 outside students finish a real project, with zero data-loss reports.

## P Pilot (owner)

The release needs three students (done-when 5). The concept's outcome goals are separate and measured here, not gates on the release:

- ≥ 5 outside students finish a real NHD bibliography in opt-in sessions.
- A librarian compares errors per 20 entries in their bibliographies against NoodleTools or hand-made ones, on opt-in samples.
- The librarian labels the checkable mistakes in those samples before the checks run on them; report recall (concept goal ≥ 90%), false flags per 20 entries, and the sample count. Real student work is the only place that recall can be measured: the fixtures change real entries on purpose.
- Zero data-loss reports.

## Decisions

From the research, the owner's answers and Codex review on 2026-12-10. Each becomes a decision record in `docs/decisions/` when its milestone starts.

| ID | Decision | Why |
| --- | --- | --- |
| VD1 | The owner asked for about 250 h covering the Musts and every Should item. The plan sums to 280 h after review, and the owner accepted that on 2026-12-10; the checkpoint re-estimates, and any cut is the owner's call | The concept doc says v1 ships when its Musts pass, not on a date; review found design requirements the first draft left out |
| VD2 | URL lookup is self-hosted in v1: Zotero's translation-server built from a pinned commit behind Smokescreen. Not the Docker Hub image (January 2025, before upstream's November 2026 redirect and rebinding checks). Not Wikimedia's Citoid: its rate limits are unpublished and its terms don't cover a third-party app | Most student sources are web pages; translation-server is maintained (commits this week), AGPL-3.0 like Quotato, and run unmodified as its own service. Smokescreen is maintained (v1.0.1, MIT) and stays the second SSRF layer |
| VD3 | Teacher handoff in v1 is a printed PDF through `window.print()`; the read-only link waits for v1.1 sync. A JS PDF library (pdfmake) only if teachers need page numbers from Safari or Firefox | Owner's call; CSS paged media works in all three engines (Safari since 18.2), margin boxes only in Chrome |
| VD4 | Chicago 17 stays the NHD default until I0.1 shows NHD's 2026–27 rules name the 18th; Chicago 18 ships as an option either way | NHD's booklet followed the 17th (PoC D14); the CSL repo's unsuffixed Chicago file is now the 18th, so the edition is a choice, not a lag |
| VD5 | Autosave to a file is Chromium only; Safari and Firefox keep download reminders | Both oppose the File System Access API and neither ships it; installed Chrome keeps the permission, a plain tab needs one click per launch |
| VD6 | Order keys from `fractional-indexing` with random jitter and the item id as the tiebreak; `Y.Array` moves are never used | `Y.Array` has no move, and delete plus insert duplicates or loses items under concurrency; two clients inserting into one gap make equal keys without jitter |
| VD7 | Sentence case is a conversion the student confirms, never automatic proper-noun detection | Zotero documents that software can't know proper nouns; no maintained library does it |
| VD8 | Two-column order is our own column detection over PDF.js text items, stored as an additive list of verified canonical ranges; canonical page text doesn't change | PDF.js keeps content-stream order with no upstream fix, and no maintained JS XY-cut library exists; one contiguous range can't hold a selection across a column break |
| VD9 | Copy promises italics and the right citation in Docs and Word, not hanging indents | Reports say Docs drops a pasted hanging indent and Word keeps only the negative first-line indent; V6 tests it |
| VD10 | Trusted Types enforced in v1, report-only first | Baseline since early 2026 in all three engines; Svelte 5.51+ has its own policy |
| VD11 | Managed-Chromebook wipes are warned about until an autosave file or a backup the student confirms is in Drive exists; never inferred from `persisted()`, never cleared by a local download | Ephemeral and guest sessions delete IndexedDB at sign-out whatever `persist()` says, and no API reveals the mode |
| VD12 | Hosting: static app on a free static host; the server on one small VPS (about $5 to $7 a month), sized after V2's memory measurement. A page for teachers and school IT explains how to allow-list the domain | Only school admins can ask Securly or GoGuardian to recategorize a domain, so the ask has to go through teachers |
| VD13 | A style is offered only once the project schema, the backup importer, Q001's field tables and a restore test accept it; a PoC-era backup keeps restoring | The importer validates `style` against a fixed list, and backup verifies with the importer, so a new style would make its own projects fail to back up |
| VD14 | Routes must survive a hard reload on the static host: one fallback page for every path, or ids in the query string; decided and tested in V0 | Ids are made in the browser, so no page exists for them at build time |
| VD15 | On Chromium, projects live in a folder the student picks (Drive on a Chromebook): each browser writes its own doc-only file per project, every file merged by Yjs on read, attachments shared and written once. Safari and Firefox keep browser storage with a neutral badge. Decision 0018, supersedes VD5 | The owner: the At risk warning shows everywhere, backups are a chore, and it's unclear where the work is. Chrome can deny `persist()` without asking, and a browser-only store ties the work to one profile that a managed Chromebook can wipe |

## Owner tasks

Only the owner can do these; each milestone that needs one says so.

- I0: the Chromebook run, NHD's 2026–27 rule book, database exports through a school login.
- V2: the domain and the VPS.
- V6: the paste test in Google Docs on a Chromebook and in Word.
- V8: autosave to Drive and a sign-out on a real managed Chromebook.
- V10: the done-when flow on a real Chromebook.
- Checkpoint: any scope cut.
- P: the pilot students, the librarian comparison, and the teacher / IT allow-list page sent to their schools.

## Not in v1

v1.1: link sync for groups and devices, the read-only teacher link, the browser extension, verification (Crossref, Open Library, link checks, retractions), the term bank, query builder and search log, corroboration, spot-check, NHD categories and the process paper, `.docx` export. v2: in-app search, citation chasing, evidence coverage, more styles, desktop and mobile wrappers.

## Review log

2026-12-10, Codex round 1 (`.runs/2026-12-10-v1-plan/`, not committed): 20 findings, all taken. The plan gained safe merge on import, autosave that never claims a stale file, a Chromebook warning that needs a real copy, multi-range selectors for two-column capture, re-anchoring, routes that survive reload, style schema and backup rules, explicit Full / Short and indirect copy, APA's own copy path, the Quick cite save guard, a cold offline test, Q001 tables per kind, server resource gates, goldens moved to the milestones that build them, the question model before Read, a paste test that fails on lost italics, expected fields for imports, scope cuts back to the owner, the release run last, and the pilot's outcome goals.

2026-12-10, Codex round 2: 20 findings, all taken. Four are bugs in the PoC code today, fixed where the plan rebuilds that code: Save as project tombstones its sources before the destination write commits (V1); attachments can push a project past the 300 MB backup cap (V3); the lookup retry rebuilds only DOI and ISBN (V2); a note keeps a stale page locator after the page is confirmed (V4). The rest: merge stages only new keys instead of reusing restore's rollback, the Chromebook warning needs Drive, column capture resolves endpoints in reading order, stale-copy warnings, APA interviews kept in NHD, Q001 per new style, Trusted Types scoped to app documents, re-anchoring against frozen positions, the question merge rules, keyboard capture, server quota tests, scan clips as blobs, a real printed PDF, pilot recall, and the 3-engine spec selection. Two rounds done; no third.

## Research

Checked 2026-12-10 for this plan. API support is from MDN's browser-compat-data; the rest from the projects' own repos and docs.

- translation-server: [repo](https://github.com/zotero/translation-server) (commits to 2026-12-07; AGPL-3.0; SSRF checks added 2026-11-25), Docker Hub image last pushed 2025-01-21
- [Smokescreen](https://github.com/stripe/smokescreen) (v1.0.1, 2025-11-25; pushed 2026-12-04)
- [Citoid API](https://www.mediawiki.org/wiki/Citoid/API), [Wikimedia API policy](https://meta.wikimedia.org/wiki/API_Policy_Update_2024)
- [CSL styles](https://github.com/citation-style-language/styles): `chicago-notes-bibliography.csl` is the 18th edition; MLA updated 2026-02-03
- Citation.js: `@citation-js/plugin-ris` and `@citation-js/plugin-bibtex` 0.9.0 (2026-09-18)
- [Zotero: sentence casing](https://www.zotero.org/support/kb/sentence_casing)
- [fractional-indexing](https://github.com/rocicorp/fractional-indexing) 4.0.0; [Yjs: moving list items](https://discuss.yjs.dev/t/moving-elements-in-lists/92)
- PDF.js 6.5.438 text-layer order: open issues, no reordering upstream
- [Chrome: persistent permissions for File System Access](https://developer.chrome.com/blog/persistent-permissions-for-the-file-system-access-api); [web-features: File System Access](https://web-platform-dx.github.io/web-features-explorer/features/file-system-access) (Firefox and WebKit opposed)
- [WebKit: tracking prevention](https://webkit.org/tracking-prevention/) (7-day cap in tabs, Home Screen apps exempt); [WebKit: storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/); [MDN: storage quotas and eviction](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)
- [ChromeOS ephemeral mode](https://support.google.com/chrome/a/answer/3538894)
- [MDN: require-trusted-types-for](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy/require-trusted-types-for); Svelte changelog 5.51 (`svelte-trusted-html`) and 5.52 (`{@html}` takes TrustedHTML)
- [Securly category lookup](https://docs.securly.com/docs/category-lookup-tool), [GoGuardian categories](https://docs.goguardian.com/products/admin/website-categories)
- Paste reports: [Zotero forum on Word](https://forums.zotero.org/discussion/comment/438701/), [Zotero forum on Docs](https://forums.zotero.org/discussion/comment/306008/)
