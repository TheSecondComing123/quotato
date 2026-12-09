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

Crossref's CSL-JSON uses Crossref type names and `name` for organizations; ingest has to map both (plan M1 step 3).

## golden/

`mla9.json` (8 cases, MLA-selected student essays) and `chicago17.json` (15 cases, NHD's Annotated Bibliography Booklet). Each case gives its source page and lists under `derived` anything not copied verbatim: italics for MLA (the essay PDFs carry none), and for Chicago curly quotes, roman punctuation after italics, and CMOS-abbreviated page ranges. Modes a source doesn't show are absent.

## holdout/

151 bibliography entries from 10 MLA-selected student essays (2022–2026) and MNHS's NHD sample bibliography, transcribed into CSL-JSON as written, mistakes kept. Each entry has `asWritten`, `csl`, `proposed` labels (Q001 / Q003 / Q009 only) and `otherMistakes`. Labels: 1 × Q001, 0 × Q003, 0 × Q009. These essays are edited models, so the set measures false flags well and recall barely.
