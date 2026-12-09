# 0004 Canonical text

Status: accepted

## Context

H2 stores canonical page text per (blob, extractor) and anchors highlights by offsets into it. That only works if the pinned PDF.js gives the same text for the same file in every browser and on every run. Spike S1d ran extractor v1 on the 6 fixture PDFs in Chromium, Firefox and WebKit to check this before any reader code exists.

## What we measured

Setup (spike code in `spikes/s1d/`, not kept):

- `pdfjs-dist` 6.5.438, served same-origin from a small Node static server on 127.0.0.1:8601. `getDocument` got `cMapUrl`, `cMapPacked: true`, `standardFontDataUrl`, `wasmUrl` and `iccUrl`, all pointing at the package's own `cmaps/`, `standard_fonts/`, `wasm/` and `iccs/`. These are still the 6.x option names.
- Real worker: `GlobalWorkerOptions.workerSrc` set to `pdf.worker.mjs`, and each run asserts `loadingTask._worker.port instanceof Worker` (the fake worker uses a `LoopbackPort`). Playwright saw one `pdf.worker.mjs` worker start per document.
- Extractor v1 as written: `getTextContent({ disableNormalization: true, includeMarkedContent: true })`, skip marked-content items and items with `str === ''`, concatenate `str`, add `\n` when `hasEOL`, then `normalize('NFKC')`, then SHA-256 per page.
- A second variant, v1b, was computed from the same text content for comparison: the only change is that an empty item with `hasEOL` still adds `\n`.
- Playwright 1.65.2: Chromium 159.0.8154.6, Firefox 159.0, WebKit 27.2. Two runs, each with a fresh browser per engine.
- Passage check: for each of the 120 passages in `packages/fixtures/passages.json`, is `quote` a substring of the text of its stated page? Strict is an exact substring. Lenient applies the same steps to both sides: join `-\n` before a lowercase letter, turn every run of whitespace (`\n` included) into one space.

## Result

### Hash agreement

406 pages, 6 runs per page. Every page hash matched across all three browsers and both runs, for v1 and for v1b. Pass.

| PDF | Pages | Characters | Empty pages | Pages that differ |
| --- | --- | --- | --- | --- |
| arxiv-2410.24217 joule | 6 | 19,903 | 0 | 0 |
| arxiv-2412.20407 eclipse | 40 | 105,314 | 0 | 0 |
| arxiv-2501.15884 galileo | 6 | 9,025 | 0 | 0 |
| crisis-1920-10 | 52 | 146,086 | 0 | 0 |
| souls-of-black-folk-1903 | 288 | 403,837 | 13 | 0 |
| us-reports brown-v-board | 14 | 29,824 | 0 | 0 |

Caveat: no fixture made PDF.js fetch a CMap, a standard font or a wasm decoder during text extraction (the request log shows only the page, `pdf.mjs` and `pdf.worker.mjs`). So this run does not test whether those assets change text across browsers. Text extraction runs entirely in the worker in plain JS, so there is no obvious place for a browser to differ, but it is not shown.

### Extractor v1 drops most line breaks

PDF.js often reports a line end as a separate item with `str: ''` and `hasEOL: true`. v1 skips empty items before it looks at `hasEOL`, so those line breaks vanish and words from adjacent lines are glued together. Example from the eclipse paper, page 1:

```
v1:  ...(2471 BC)Amelia Carolina SparavignaDipartimento di Scienza...
v1b: ...(2471 BC)\nAmelia Carolina Sparavigna\nDipartimento di Scienza...
```

v1 loses 13,738 line breaks across the fixtures (joule 144, eclipse 1,280, galileo 10, Crisis 4,056, Souls 8,183, Brown 65). It hits 389 of the 406 pages.

### Passage match

Found on the stated page, Chromium run 1 (all runs give the same text):

| PDF | n | v1 strict | v1 lenient | v1b strict | v1b lenient |
| --- | --- | --- | --- | --- | --- |
| joule | 20 | 1 | 18 | 1 | 18 |
| eclipse | 20 | 3 | 3 | 3 | 20 |
| galileo | 20 | 3 | 20 | 3 | 20 |
| Crisis | 20 | 1 | 1 | 1 | 19 |
| Souls | 20 | 0 | 0 | 0 | 19 |
| Brown | 20 | 0 | 20 | 0 | 20 |
| Total | 120 | 8 | 62 | 8 | 116 |

Strict is low because most quotes cross a line end, where the quote has a space and the page text has `\n`. That is expected: R7's check must compare a selection to page text, not a quote typed with spaces.

The 4 misses under v1b lenient, none found on any other page either:

- a003 (joule p1): page text has `39K` (superscript mass number, no space), the quote has `39 K` from pdftotext.
- a008 (joule p1): the quote keeps `quantum-degenerate`; the lenient rule joins `quantum-\ndegenerate` into `quantumdegenerate`. It matches if the hyphen is kept, so this is the matcher, not the text.
- a068 (Crisis p19): pdftotext's layout mode dropped the word `stifled` (`turned back to a stifled hidden longing`); PDF.js and `pdftotext -raw` both have it. The quote is missing a word that is on the page.
- a087 (Souls p72): the em dash sits in a different place. PDF.js gives `needs, — needs it for the`; the quote has `needs, needs it ... and for — the`. Item order around a stray OCR glyph differs between the two extractors.

### Extraction time

Milliseconds for the whole document (load, every page's text content, both variants, hashing), run 1 / run 2. The joule row is the first document in each browser, so it includes worker start-up.

| PDF | Pages | Chromium | Firefox | WebKit |
| --- | --- | --- | --- | --- |
| joule | 6 | 269 / 304 | 540 / 661 | 334 / 346 |
| eclipse | 40 | 142 / 189 | 237 / 239 | 191 / 230 |
| galileo | 6 | 74 / 81 | 90 / 100 | 76 / 88 |
| Crisis | 52 | 179 / 195 | 382 / 377 | 496 / 303 |
| Souls | 288 | 340 / 428 | 954 / 936 | 883 / 715 |
| Brown | 14 | 70 / 79 | 104 / 98 | 94 / 106 |

Worst case is under 1 s for the 288-page book.

## Decision

The canonical-text layer stays: page text from the pinned PDF.js is byte-identical across Chromium, Firefox and WebKit and across runs on all 6 fixtures. H2 is not at risk on this evidence.

Extractor v1 is not kept as written. Extractor v1 becomes v1b: skip marked-content items; for every other item append `str` (possibly empty), then `\n` if `hasEOL`; then NFKC. Dropping empty items before checking `hasEOL` glues words across lines and loses 54 of the 116 passages that v1b finds.

## Follow-ups

- Re-run the hash check on the S1e fixtures that actually need CMaps, a non-embedded standard font and a JPEG 2000 image, since none of these 6 did.
- Swap or fix the 4 passages before M3 (a003, a068, a087 as text mismatches; a008 is a matcher rule) and log the swaps, as the plan says.
- The H2 harness should match hyphenated line ends both ways (joined and kept), since passages keep the hyphen when the hyphenated form is the real word.
- NFKC leaves spacing diacritics alone (`Jiˇrí` in the joule author list stays as is). Harmless for anchoring, worth knowing for search.

## Follow-up 2026-12-09: CMaps, standard fonts and JPEG 2000

Extractor v1b (same `spikes/s1d/` page, same getDocument options) on the three small S1e files in `spikes/s1ef/pdfs/`, in Chromium 159.0.8154.6, Firefox 159.0 and WebKit 27.2, 2 runs each with a fresh browser per run. Each file was extracted twice per run: with the default options, and with `useSystemFonts: false` as the reader ships it (0005). Assets were checked in the static server's request log.

| File | Assets fetched (default) | Extra with `useSystemFonts: false` | v1b text | Pages that differ |
| --- | --- | --- | --- | --- |
| `90ms_rksj_h_sample.pdf` | `90ms-RKSJ-H.bcmap`, `Adobe-Japan1-UCS2.bcmap` | `LiberationSans-Regular.ttf` | `Hello ASCII\n日本語テスト` | 0 of 1 |
| `nonembedded_type1_tounicode.pdf` | none | `LiberationSans-Regular.ttf` | `óo€íoXABéê` | 0 of 1 |
| `issue19326.pdf` | none | `LiberationSans-Regular.ttf` | empty | 0 of 1 |

Every page hash (v1 and v1b) matched across all three browsers, both runs and both option sets. The standard font file does not change the text: the hashes with and without it are the same.

What this does and does not cover:

- CMaps: fetched and exercised in every browser. Pass.
- Standard fonts: only fetched with `useSystemFonts: false`. With the default, the browser's own fonts are used and nothing is requested. Text is identical either way. Pass.
- wasm: never fetched. `getTextContent` does not decode images, so `openjpeg.wasm` (and `jbig2.wasm`) cannot affect canonical text. They only load when rendering, as in 0005.
- NFKC folds the masculine ordinal `º` to `o`, so this file reads `óo€íoXABéê` here and `óº€íºXABéê` in the reader's raw text (0005). Expected from NFKC; it matters when M3 maps v1b offsets back to the text layer.
