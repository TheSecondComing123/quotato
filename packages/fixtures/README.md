# Fixtures

Inputs the PoC gates compare against (docs/poc-plan.md, S0). Everything here except this README is frozen: `node scripts/check-frozen.mjs` fails if a file changes, appears or disappears. Re-freeze with `--write` only on purpose, and say why in the commit.

## recorded/

Live lookup responses, recorded 2026-12-09 with `scripts/record-lookups.mjs`. Each file holds every request in the app's order (PRD D8): Crossref `/works/{doi}/transform` with `Accept: application/vnd.citationstyles.csl+json`, then doi.org content negotiation on a 404; ISBNs follow `@citation-js/plugin-isbn` (`/isbn/{isbn}.json`, then each author and language record). Recorded without `mailto`, so replay should match on path and ignore that query parameter.

| File | What it tests |
| --- | --- |
| `doi-10.1353_gpq.2017.0046` | journal article, Crossref, plain case |
| `doi-10.1353_gpq.2020.0020` | author with a diacritic (Uekötter) |
| `doi-10.3389_feart.2026.1879741` | three authors |
| `doi-10.3138_ttr.25.2.163` | dirty data: one author split into "José Antonio" and "Aguilar Rivera" |
| `doi-10.5149_9780807882917_burns.12` | book chapter |
| `doi-10.7208_chicago_9780226309965.001.0001` | monograph (Crossref type) |
| `doi-10.1002_9781119414261` | edited book, editor and no author |
| `doi-10.5962_bhl.title.138593` | organization author sent as `name`, with a trailing period |
| `doi-10.48550_arXiv.2412.20407` | DataCite via doi.org after a Crossref 404 |
| `doi-10.48550_arXiv.2501.15884` | DataCite; surname particle (De Angelis) |
| `isbn-9780679444329` | ISBN-13; Open Library returns a wrong title ("The great migration") for *The Warmth of Other Suns* |
| `isbn-9780374500016` | translated book (Marion Wiesel as contributor) |
| `isbn-0226309959` | ISBN-10 |
| `isbn-9780140189988` | reprint with an introduction credit |
| `isbn-9780140154030` | edited volume, editors only in `by_statement` |
| `doi-10.1353_cj.2011.0009` | journal article also copied in `golden/mla9.json` (Frost) |
| `doi-10.1177_0003122410368929` | three authors, subtitle in Crossref's `subtitle` (Pontikes) |
| `doi-10.1353_sor.2004.0067` | four-digit page range (Schrecker) |
| `isbn-9780226309958` | ISBN-13 of `isbn-0226309959`; same Open Library edition (Q009 fixture) |

Crossref's CSL-JSON uses Crossref type names and `name` for organizations; ingest has to map both (plan M1 step 3).

## golden/

`mla9.json` (8 cases, MLA-selected student essays) and `chicago17.json` (15 cases, NHD's Annotated Bibliography Booklet). Each case gives its source page and lists under `derived` anything not copied verbatim: italics for MLA (the essay PDFs carry none), and for Chicago curly quotes, roman punctuation after italics, and CMOS-abbreviated page ranges. Modes a source doesn't show are absent.

`derived.json` (12 cases): 11 take a raw recording as input, with the CSL-JSON ingest must produce from it and the rules that produce it; 1 is hand-made for a single-name author. Every mode in it is derived from the rules the copied cases show. Recording defects (truncated titles, missing places, catalog punctuation) stay in the expected output and are listed per case.

`notes.json` (3 cases): a passage from a fixture PDF, its physical page and page offset, and the expected MLA and Chicago copy. The copy layout is derived; M2 confirms it.

35 citation goldens in all. Copied cases don't show every mode; `derived.json` does.

v1 adds three files for the new source kinds (v1 plan I0.2, frozen 2026-12-10, nothing reads them yet):

- `mla9-v1.json` (11 cases): MLA Style Center ninth-edition pages (database article, newspaper, archival documents, a letter in a collection, images, a museum photograph, video, a time stamp). One case, an artifact with no maker or date, is derived.
- `chicago17-v1.json` (9 cases): the booklet examples S0 didn't use (map, two videos, a magazine in a database) and the Turabian 9 quick guide (newspaper in a database, music video, audio interview). A museum photograph and an artifact are derived from the booklet's image template; `noteShortAt` (a short note citing a time stamp) is derived.
- `chicago18.json` (3 cases): Chicago 17 cases the 18th edition's published change list rewrites (13.23 et al. in notes, 8.160 five-letter prepositions), plus one control. Rules that only make an element optional aren't applied (VD4).

`copy.json` (4 cases, v1 plan I0.3): what one copy puts on the clipboard. A Chicago short-note copy, MLA's `qtd. in` (copied from the MLA Style Center), and Chicago's `quoted in` in full and short form over a real quote in the Souls fixture (derived). APA's copy cases are in `copy-apa.json` (V9).

V9 adds two files for APA 7. apastyle.apa.org answers scripts with an Incapsula bot wall, which Quotato's tools don't get past, so no case is copied from a page: unverified until someone compares each against the APA Style page named in its `check`.

- `apa7.json` (7 cases): reference-list entries and in-text citations. Four are APA's sample references written from the Publication Manual's well-known samples (`status: recalled`), three are derived from the rules on made-up works.
- `copy-apa.json` (4 cases): an APA quote with its locator, `as cited in` for an indirect quote (with and without the original's year), and a personal interview that is cited in text and absent from the reference list. All derived.

## holdout/

151 bibliography entries from 10 MLA-selected student essays (2022–2026) and MNHS's NHD sample bibliography, transcribed into CSL-JSON as written, mistakes kept. Each entry has `asWritten`, `csl`, `proposed` labels (Q001 / Q003 / Q009 only) and `otherMistakes`. Labels: 1 × Q001, 0 × Q003, 0 × Q009. These essays are edited models, so the set measures false flags well and recall barely.

Since the holdout is almost clean, H5 recall gates on four hand-made fixtures; the holdout gates false flags (PRD H5, D4):

- `q001.json` (14 flagged, 8 quiet) and `q003.json` (12 flagged, 6 quiet): one change to a real holdout or NHD entry each (a required field removed; a database moved into publisher or author), plus real look-alikes such as a pre-1900 book with a city instead of a publisher, or Gale as the real publisher of its own encyclopedia.
- `q002.json` (4 flagged, 4 quiet): notes with and without locators.
- `q009.json`: 5 source lists with real duplicates (one DOI in two forms, ISBN-10 vs ISBN-13, ISBN vs DOI for one book, typed vs looked up) plus near misses that must stay quiet.

## urls/

URL lookups (plan I0.6), kept out of `recorded/`, which the tests and e2e replay read as DOI and ISBN lookups. Recorded 2026-12-10 through translation-server run with Node on localhost, unmodified, at commit dc641b4 (2026-12-07; translators 474691f): the app's `POST /web` with the page URL as plain text, then `POST /export?format=csljson` with what it returned. The server's default user agent, from a home connection. `accessed` in each export is the recording date, so replay pins the clock or ignores it.

- 16 pages come back as items: news (NPR, CBS Chicago, KQED, KPBS, Vox), museum items (Art Institute of Chicago, MFA Boston), government and archive pages (archives.gov, NPS, the American Presidency Project, Miller Center, MNopedia), blogs (Library Company, World Literature Today) and two YouTube videos.
- Several are wrong in the ways students meet: the MFA item and one YouTube video come back untitled, NPS gives its mailing address as the author, Miller Center’s title ends in “| Miller Center”, and most news pages lose their site name.
- 8 fail, and stay as the app’s manual-form cases: 403 from MoMA, loc.gov (twice, Chronicling America included), the FBI vault, World History Encyclopedia and the Smithsonian; 429 from the Met; a dead link at the UK National Archives (400).

## backups/

Two backups the PoC wrote (v1 plan I0.7), made 2026-12-10 by `e2e/make-backup-fixtures.test.ts` (run with `MAKE_FIXTURES=1`): `mla-9.quotato` and `chicago-17-notes.quotato`, one per style the PoC offers. Each holds a looked-up journal article (replayed `doi-10.1353_cj.2011.0009`), a typed telephone interview, and a typed source with the Joule PDF attached, three notes from it, one deleted, and the source's title edited. `*.summary.json` is `window.quotato.summary()` at backup time; `e2e/backup.test.ts` restores each file in an empty browser and expects that summary, so a later format change that can't read a PoC backup fails there.

## checks/

The fixtures for v1’s next six checks and for Q001 on the new kinds (plan I0.4, frozen 2026-12-10 before V7 builds them, PoC D4), apart from `holdout/`, whose test reads every file but the PoC’s `q00N.json` as a bibliography. Each file’s `about` states the rule its labels freeze:

- `q004.json` (5 flagged, 5 quiet): passages from the Brown and *Crisis* PDFs that are someone else’s words inside the source, and look-alikes (the same passage with its speaker recorded, the author’s own words around a quoted phrase, an OCR stray quotation mark). Checked against pdftotext.
- `q005.json` (6 / 5) title case, `q006.json` (5 / 5) malformed authors, `q007.json` (4 / 4) undated web sources, `q008.json` (4 / 5) a DOI hidden in a publisher URL: one change to a real holdout or golden entry, as in the PoC fixtures. Q005’s `apa7` cases wait for APA.
- `q010.json` (3 / 4): NHD projects with sources missing primary or secondary.
- `q001-v1.json` (26 / 30): every v1 golden input as a valid case in MLA 9, Chicago 17 and Chicago 18, and one field removed from each; one case shows Chicago 18 no longer needs the place of publication.
- `q001-apa.json` (17 / 16, V9): the Chicago 17 cases of `q001-v1.json` with APA's needs, and APA's PoC kinds made from `apa7.json`. Derived: the APA Style pages were behind a bot wall.
- `holdout-labels.json`: the new codes’ labels on the PoC holdout’s entries, kept apart from the holdout files. Three real Q008 entries; everything else expects none of the new codes.

## imports/

Import fixtures (plan I0.5), frozen before V3 builds import:

- `crossref-*.ris` and `crossref-*.bib`: Crossref’s own RIS and BibTeX for three golden DOIs, byte for byte as doi.org served them on 2026-12-10 (the BibTeX starts with a space). `files.json` gives each file’s expected fields and MLA 9 entry. Crossref’s RIS for Pontikes carries only the main title, so its expected entry has it too.
- `paste-mla9.json` (18 entries) and `paste-chicago17.json` (22): a pasted Works Cited and Bibliography built from the goldens, as HTML and as plain text, with each entry’s expected fields.

- `zoterobib.ris` and `zoterobib.bib`: a six-source ZoteroBib bibliography exported through Zotero’s translators, the way zbib.org does it, with `zoterobib.json` giving each item’s fields. Three carry real lookup errors (a doubled author, a translator filed as editor), kept as written.

- `jstor-*.ris`: JSTOR’s RIS for Balleck, Goldman and Crouch, exported by the owner, cased in `files.json`. The season sits only in JSTOR’s C1 note, and Crouch’s title loses its colon.

Still to come: the NoodleTools, EBSCO, ProQuest and Gale exports (school login, owner task).

## anchoring/

The v1 anchoring gate (plan V4, design Re-anchor), in `packages/core/src/reader/anchor.test.ts`.

- `pagetext-e1.json`: the stored page text of the six H2 PDFs under extractor v1, as the reader stores it: pinned PDF.js 6.5.438 in Node (legacy build, with its CMaps and standard fonts) and `canonicalPage` from `packages/core/src/reader/canonical.ts`.
- `notes-v1.json`: 200 notes on that text, stored as capture stores them. 120 are the passages below, found with the H2 harness's matching rule (`e2e/anchor.ts`), each exactly once on its page. 80 are a four-to-six-word phrase whose same words occur again within two pages, stored at an occurrence that isn't the first. Method in the file's `about`.

## passages.json

120 anchoring passages, 20 per fixture PDF, picked with poppler's `pdftotext` (not Quotato's pipeline). 39 cross a hyphenated line break. Method and rules are in the file's `about`.

## pdfs/

Eight PDFs; source and licence for each are in `LICENSES.md`.

`two-columns-interleaved.pdf` (v1 plan V4, VD8) was written by hand on 2026-12-10: one page, a title across both columns, then two columns of eight lines whose content stream alternates left and right line by line, so content order interleaves them. Helvetica, no embedded font. Its frozen passage, which crosses the column break, is `ACROSS` in `e2e/backup.test.ts`. `page-labels-from-47.pdf`, written the same way, has three pages whose PDF page labels are 47, 48 and 49, for the page confirm's suggestion.

`scanned-page.pdf` (v1 plan V4, Read states) was written by hand on 2026-12-11: page 1 has one line of Helvetica text, page 2 is only an 8×8 grey image stretched over most of the page, a scan with no text layer. `locked.pdf` is the same file encrypted with pypdf 7.3.1 (AES-128, user password `quotato`, no owner password), for the password state.

## Crossref contact address

Not set. The plan wants a project address (never a personal one) in config for Crossref's `mailto`; until one exists, lookups go without it, as the recordings did.
