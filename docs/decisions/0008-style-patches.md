# 0008 Style patches and post-render steps

Status: accepted

## Context

M1 step 4. Decision 0003 listed every golden mismatch of the stock styles and its cause; D3 and D16 say style fixes go in one tracked patch per style, NHD-only hunks are labelled and stay local, general hunks get an upstream issue, and what CSL can't express runs as a tested step around citeproc. This records the patches, the steps, the input shapes and the score.

## What was built

- `packages/core/src/cite/styles/`: the three pinned files from 0003, unchanged (sha256 still `e1432698…`, `8abfd3df…`, `ac864c7c…`), plus `mla9.patch` and `chicago17.patch`.
- `scripts/gen-styles.mjs` applies each patch with `patch -F0` (a hunk that no longer applies exactly fails instead of landing elsewhere) and precompiles style and locale with `CSL.parseXml` into `packages/core/src/cite/gen/*.json`. That folder is git-ignored. `pnpm check` and `pnpm build` run the script first, and `vitest.config.ts` imports it, so every test run, `pnpm golden:cite` included, renders fresh output.
- `packages/core/src/cite/render.ts`: `createCiter(style)` with `setItems(items)` (copies, then `updateItems(allIds)`) and `render(id, mode, locator?)` → `Result<{ html, text }>`. Bibliography and MLA entries come from `makeBibliography` filtered to one id; notes and in-text from `makeCitationCluster` at position 0 (full, in-text) or 1 (short). `text` is citeproc's own text output, not stripped HTML. Errors: `C001` item not loaded, `C002` citeproc threw.
- HTML classes: citeproc's inline styles become `csl-roman`, `csl-small-caps`, `csl-no-small-caps`, `csl-no-bold`, `csl-underline`, `csl-no-underline`, `csl-baseline`; italics stay `<i>`, bold `<b>`.
- `apps/web/src/lib/workers/cite.worker.ts`: one citer per style for the worker's life, the `setItems` / `render` protocol, replies `{ id, result }`.

## Patch hunks

Every hunk opens with an XML comment naming the golden case, its source and its label.

| Style | Rule | Cases | Label | Hunks |
| --- | --- | --- | --- | --- |
| MLA 9 | seasons lowercase (style locale terms) | mla-frost-journal-season, mla-schrecker-journal-page-range | general | 1 |
| MLA 9 | an authored book prints its volume ("Vol. 1, D. Appleton") | mla-spencer-multivolume | general | 1 |
| Chicago 17 | a `collection` title is italic | chi-maps-of-liberia-collection | general | 4 |
| Chicago 17 | a speech joins description and date with a comma ("Speech, April 16, 1945.") | chi-truman-speech-audio | general | 2 (shared with Griffin) |
| Chicago 17 | season-03 is "Fall" | chi-ballek-journal-jstor | NHD-only | 1 |
| Chicago 17 | circa is "c. 1856", unbracketed, in the plain date's place | chi-griffin-drawing-archive | NHD-only | 7 |
| Chicago 17 | a graphic gives medium before date | chi-griffin-drawing-archive | NHD-only | 4 (2 shared with Truman) |
| Chicago 17 | an archive with only an accession number reads "Archive (number)" | chi-gadoua-newspaper-database, chi-griffin-drawing-archive | NHD-only | 3 (1 shared with Williams) |
| Chicago 17 | an interview's own place follows its description | chi-williams-in-person-interview | NHD-only | 3 (1 shared) |
| Chicago 17 | short notes for interviews keep "by author" | chi-johnson-telephone-interview, chi-williams-in-person-interview | NHD-only | 1 |
| Chicago 17 | interviews are listed in the bibliography | chi-johnson-telephone-interview | NHD-only | 1 |
| Chicago 17 | no "n.d." for a manuscript in an archive | chi-reagan-manuscript-collection | NHD-only | 1 |
| Chicago 17 | an unsigned newspaper article leads with its title | chi-lusitania-newspaper-no-author | NHD-only | 2 |
| Chicago 17 | a web page's `available-date` prints "Last modified …", and the access date stays | chi-dyson-website | NHD-only | 2 |

MLA: 2 hunks, both general. Chicago: 28 hunks; the two general rules cover 6 of them. Cases: 5 general (Frost, Schrecker, Spencer, Maps, Truman), 8 NHD-only (Ballek, Griffin, Reagan, Johnson, Williams, Gadoua, Lusitania, Dyson), the same split 0003 predicted.

The style's own `status` + `issued` path ("last modified" for web pages, CMOS18 14.104) was not used for Dyson: it joins the date to the site name with a comma in the bibliography where the booklet has a period, and it still drops the access date.

## Steps around citeproc

| Step | When | Where | Cases |
| --- | --- | --- | --- |
| MLA: an organization author that is also the publisher is dropped from a copy of the item | before rendering, in `setItems` | `postprocess.ts` `dropPublisherAuthor` | rec-field-museum-organization (entry, in-text) |
| MLA: university presses shorten (U of Chicago P, Oxford UP; MIT Press stays) | after rendering, MLA entry | `postprocess.ts` `shortenPress` | rec-grossman-book-doi, rec-grossman-book-isbn10, rec-burns-chapter |
| MLA: a plain URL loses its scheme; DOI URLs, `href` targets and title text don't | after rendering, MLA entry | `postprocess.ts` `stripUrlScheme` | mla-cartwright-web-article, mla-guilford-web-article |
| U+202F before `: ; ? !` goes back to a plain space | after rendering, both styles | `render.ts` | rec-field-museum-organization (MLA entry, Chicago bibliography and full note) |

The string steps change only the last occurrence of the item's own value outside tags (MLA puts publisher and URL after the title), so a title that repeats it is left alone. Their unit tests are in `postprocess.test.ts`.

The last row is new. citeproc turns the space before `: ; ? !` into U+202F (French spacing) in every locale. The S1c runner collapsed all whitespace before comparing, which hid it; exact comparison found it in the field-museum title ("Museum : formerly").

## Input shapes

Applied in `golden.test.ts` as a per-case correction table; the frozen goldens keep their input as written. Ingest will produce these shapes.

| Case | Correction |
| --- | --- |
| chi-griffin-drawing-archive | `medium: "drawing"` |
| chi-maps-of-liberia-collection | `genre: "digital collection"` |
| chi-johnson-telephone-interview | `genre: "telephone interview"` |
| chi-williams-in-person-interview | `event-place` → `archive-place` |
| chi-truman-speech-audio | `publisher` → `archive`; `genre: "speech"`, `medium: "audio file"` |
| chi-gadoua-newspaper-database | `source` → `archive` (accession number already in `archive_location`) |
| chi-dyson-website | `issued` → `available-date` (the booklet's date is a last-modified date) |

## Result

`pnpm golden:cite`, exact HTML and plain text (golden plain text = golden HTML with tags stripped and entities decoded):

| File | Mode | Match |
| --- | --- | --- |
| mla9.json | entry | 8/8 |
| | inText | 3/3 |
| chicago17.json | bibliography | 15/15 |
| | noteFull | 14/14 |
| | noteShort | 15/15 |
| derived.json | MLA entry | 12/12 |
| | MLA inText | 12/12 |
| | Chicago bibliography | 12/12 |
| | Chicago noteFull | 12/12 |
| | Chicago noteShort | 12/12 |
| **Total** | | **115/115** |

Recheck: one byte of one golden changed in memory (mla-ball-book, "Berkley" → "Berkly") fails exactly that mode, 114/115. The built worker, loaded in a worker thread, renders mla-cartwright-web-article and chi-ballek-journal-jstor byte-equal to their goldens.

`cite.worker` after `pnpm build`: 690 kB minified, 119 kB gzip (size-limit: 118.5 kB), against the 250 kB budget. The "app shell" size-limit entry now leaves out `immutable/workers/`, since each worker has its own budget (0001).

## Upstream issue drafts (not filed)

Both styles are generated by the Style Variant Builder, so these go against its templates.

**MLA: seasons should be lowercase.** The MLA 9 style prints seasons from the en-US locale, which capitalizes them ("Winter 2011"). The MLA sample essay "McCarthyism at the Movies" (MLA Style Center, Works Cited p. 9) writes "Cinema Journal, vol. 50, no. 2, winter 2011, pp. 84–103." Proposed: lowercase `season-01` to `season-04` in the style's `<locale>` block. Before filing, confirm against the Handbook or the Style Center's guidance (0003 follow-up); this patch keeps the locale's "autumn", unverified against MLA's "fall".

**MLA: volume dropped for an authored book with no container.** For a `book` with `author` and `volume` but no `container-title`, `volume-title`, `part-title`, `edition` or secondary contributor, `container1-number` takes the `author` branch and prints nothing, and `supplemental-multivolume-works` only handles volume titles, so the volume disappears. The MLA sample essay "Beauty Standards" (Works Cited p. 12) writes "Spencer, Herbert. The Principles of Biology. Vol. 1, D. Appleton, 1864." Proposed: an `<else>` in that `author` branch printing `label-volume-capitalized`.

**Chicago 17: collection titles in italics.** `title-primary` and `title-primary-short` set `collection` titles roman with bills and treaties. NHD's Annotated Bibliography Booklet (p. 18) italicizes a digital collection title ("Maps of Liberia, 1830 to 1870"). Proposed: move `collection` to the italic list. Before filing, check what CMOS 17 says for named archival collections (which are roman) versus digital collections; the fix may need to depend on `URL` or `genre`.

**Chicago 17: a speech's description and date.** For a `speech` with `genre` and no event fields, the bibliography prints "“Title.” Speech. April 16, 1945." while the note already prints "speech, April 16, 1945". The booklet (p. 30) has "Truman, Harry S. “First Speech to Congress.” Speech, April 16, 1945. Audio file, 18:13." Proposed: join the description and date with a comma in the bibliography for `speech`, as the note does.
