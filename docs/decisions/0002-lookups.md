# 0002 Lookups from the shipping path

Status: accepted

## Context

R1 resolves pasted DOIs and ISBNs in the browser. D8 sends DOIs to Crossref's `/works/{doi}/transform` with `Accept: application/vnd.citationstyles.csl+json` and falls back to doi.org content negotiation on a 404; D9 puts lookups in their own `lookup.worker`. Spike S1b checked that this works from a static build under the planned CSP, which checks every redirect hop.

## What we measured

Setup (spike code in `spikes/s1b/`, not kept):

- `lookup.worker` built with Vite 8.4.2, minified: 63.7 kB, 22.4 kB gzip. It uses `fetch` for DOIs (D8, no `mailto`) and `@citation-js/plugin-isbn` 0.5.0 for ISBNs, with `@citation-js/core` 0.9.0 and `@citation-js/plugin-doi` 0.9.0 (only its CSL-JSON parser).
- Served over local HTTPS (self-signed, port 8443) with this header on every response, the worker script included: `default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self' https://doi.org https://api.crossref.org https://api.datacite.org https://data.crosscite.org https://data.medra.org https://openlibrary.org; style-src 'self'`.
- Playwright 1.63.0: Chromium 153.0.8010.12 and WebKit 26.6. The browsers reached the network directly, with no proxy.
- All 19 recorded ids (the 15 in the fixtures README table plus the 4 added later), resolved live on 2026-12-09.

Results were the same in both browsers: same hops, same statuses, same CORS headers. "ACAO" is `Access-Control-Allow-Origin`: `*`, or "echo" when the server sent back our origin. No lookup raised a CSP violation in the page or the worker, in either browser.

| Id | Hops (host, status, ACAO) | CSP | ms (Chromium / WebKit) |
| --- | --- | --- | --- |
| 10.1353/gpq.2017.0046 | api.crossref.org 200 `*` | ok | 349 / 380 |
| 10.1353/gpq.2020.0020 | api.crossref.org 200 `*` | ok | 341 / 339 |
| 10.3389/feart.2026.1879741 | api.crossref.org 200 `*` | ok | 395 / 401 |
| 10.3138/ttr.25.2.163 | api.crossref.org 200 `*` | ok | 356 / 342 |
| 10.5149/9780807882917_burns.12 | api.crossref.org 200 `*` | ok | 338 / 338 |
| 10.7208/chicago/9780226309965.001.0001 | api.crossref.org 200 `*` | ok | 346 / 350 |
| 10.1002/9781119414261 | api.crossref.org 200 `*` | ok | 488 / 436 |
| 10.5962/bhl.title.138593 | api.crossref.org 200 `*` | ok | 350 / 347 |
| 10.48550/arXiv.2412.20407 | api.crossref.org 404 `*`; then doi.org 302 echo → data.crosscite.org 200 `*` | ok | 1161 / 1002 |
| 10.48550/arXiv.2501.15884 | api.crossref.org 404 `*`; then doi.org 302 echo → data.crosscite.org 200 `*` | ok | 684 / 560 |
| 9780679444329 | openlibrary.org 302 `*` → openlibrary.org 200 `*`; author 200 `*`; language 200 `*` | ok | 1249 / 1263 |
| 9780374500016 | openlibrary.org 302 `*` → 200 `*`; author 200 `*`; language 200 `*` | ok | 698 / 674 |
| 0226309959 | openlibrary.org 302 `*` → 200 `*`; author 200 `*`; language 200 `*` | ok | 908 / 880 |
| 9780140189988 | openlibrary.org 302 `*` → 200 `*`; 2 authors 200 `*`; language 200 `*` | ok | 647 / 747 |
| 9780140154030 | openlibrary.org 302 `*` → 200 `*`; language 200 `*` | ok | 634 / 714 |
| 10.1353/cj.2011.0009 | api.crossref.org 200 `*` | ok | 334 / 345 |
| 10.1177/0003122410368929 | api.crossref.org 200 `*` | ok | 354 / 352 |
| 10.1353/sor.2004.0067 | api.crossref.org 200 `*` | ok | 339 / 351 |
| 9780226309958 | openlibrary.org 302 `*` → 200 `*`; author 200 `*`; language 200 `*` | ok | 829 / 666 |

CORS and preflight:

- The Crossref transform request with the CSL `Accept` header sends no preflight. Chromium's DevTools protocol showed one GET and no OPTIONS. That value of `Accept` is a CORS-safelisted header, so this holds in every browser.
- Positive control: the same request with an `X-Probe` header sent an OPTIONS preflight, and the request failed. Crossref's preflight answer allows only `X-Requested-With, Accept, Accept-Encoding, Accept-Charset, Accept-Language, Accept-Ranges, Cache-Control`. doi.org's preflight answer has no `Access-Control-Allow-Headers` at all.
- A `mailto` query parameter can't trigger a preflight. It wasn't sent, because there is no project address yet.

CSP controls:

- A fetch to `https://example.com/` was blocked in both browsers, from the page and from the worker.
- Chromium fires `securitypolicyviolation` in the worker as well as the page.
- WebKit blocks the worker fetch and logs "Refused to connect" in the worker console, but fires no `securitypolicyviolation` event in the worker. It does fire the event in the page.
- WebKit logs "Failed to load resource ... 404" for the Crossref 404 before the DataCite fallback. This is console noise, not a failure.

## Result

Pass.

- All 15 original ids and the 4 later ones resolve in Chromium and WebKit.
- Only one host is reached through a redirect: data.crosscite.org, from doi.org, for DataCite DOIs.
- Open Library redirects `/isbn/{isbn}.json` to `/books/{olid}.json` on the same host.
- No fixture reached api.datacite.org or data.medra.org.

Three recordings went through N1 to N6 and citeproc 2.5.0, using styles from `citation-style-language/styles` at `df0f8b62d64dccc09ccf4ce1a315ebd5c475310b` and the en-US locale from `locales` at `1d8cae8dcf374f0afc637d4b2085ccba99efde97`. The 17th-edition notes style (`chicago-notes-bibliography-17th-edition.csl`) is present at that commit. The normalized CSL-JSON matched `derived.json` in all three cases. 13 of 15 rendered modes match:

| Case | Normalized | MLA entry | MLA in-text | Note | Short note | Bibliography |
| --- | --- | --- | --- | --- | --- | --- |
| rec-berg-review (Crossref article) | match | match | match | match | match | match |
| rec-burns-chapter (Crossref chapter) | match | mismatch | match | match | match | match |
| rec-grossman-book-isbn10 (Open Library) | match | mismatch | match | match | match | match |

Both mismatches have the same cause. The MLA style prints the publisher as given ("University of North Carolina Press", "University Of Chicago Press"). `derived.json`'s MLA render rule shortens university presses ("U of North Carolina P", "U Of Chicago P"). The CSL style has no such rule, so this is a style gap that S1c handles under D3. Our input is fine.

Live data has not drifted. For all three cases, the live response bodies (the Crossref transform, and the Open Library edition, author and language records) equal the recordings key for key, and they normalize to the same CSL-JSON.

## Decision

The final CSP `connect-src` lists only the hosts we measured:

```
connect-src 'self' https://api.crossref.org https://doi.org https://data.crosscite.org https://openlibrary.org
```

`api.datacite.org` and `data.medra.org` come out, because no fixture reaches them. If a DOI from another registration agency (mEDRA, JaLC, KISTI) is refused by CSP, R1 already handles it: the user gets the "Edit manually" form. A host is added back only with a fixture that reaches it.

D8 stands, with these additions:

- Lookups send no headers except `Accept`. Any other header triggers a preflight, and Crossref and doi.org both reject one.
- `mailto` goes in the query string once a project address exists. A query parameter keeps the request simple, so there is still no preflight.
- The static host sends the CSP header on the worker script too, not only on the HTML.
- CSP failures in the worker can't rely on the worker's `securitypolicyviolation` event, because WebKit doesn't fire it there. The worker should report a failed fetch to the app as a lookup error.

## Follow-ups

- S1c: add a D3 patch or a pre-render step for MLA university-press shortening. It is the only mismatch.
- M1 ingest: name splitting for Open Library authors. The spike split on the last space, which works for these three cases but not for particles or suffixes.
- Before v1: test a mEDRA DOI and a JaLC DOI live, and decide whether their hosts go back into `connect-src`.
- Live lookups took 340 to 1260 ms. R1's 150 ms bar applies to recorded responses only, so the UI's pending state has to cover this.

## M1 follow-up: mEDRA

Checked 2026-12-09 with `10.1402/14000` (Il Mulino; `https://doi.org/ra/10.1402/14000` answers "mEDRA"), from `lookup.worker` code (`packages/core/src/sources/lookup.ts`) in a module worker on `http://localhost`, Playwright 1.65.2, Chromium 159.0.8154.6. The page had the CSP as a meta tag and the worker script had it as a header (a worker takes its CSP from its own response). Harness in `spikes/m1-medra/`, not kept.

| `connect-src` | Hops | Result |
| --- | --- | --- |
| D17 list | api.crossref.org 404 `*`; doi.org 302 → data.medra.org blocked (`csp`) | `R001`, fetch rejects; no `securitypolicyviolation` event in the page or the worker |
| D17 list + `https://data.medra.org` | api.crossref.org 404 `*`; doi.org 302 → data.medra.org 200 `*` | resolves; CSL-JSON |

data.medra.org sends `Access-Control-Allow-Origin: *` and needs no preflight with only `Accept`. Its record has data defects ingest keeps or drops like any other: the author as a `literal`, publisher "Societ� Editrice Il Mulino" (the replacement character is in mEDRA's bytes), and `publisher-place` "IT". The responses are recorded in `packages/core/src/sources/testdata/doi-10.1402_14000.json` with a replay test.

Decision: `https://data.medra.org` belongs in `connect-src`. Without it every mEDRA DOI fails as a network error (R001), which the app can't tell apart from being offline. With it the CSP becomes:

```
connect-src 'self' https://api.crossref.org https://doi.org https://data.crosscite.org https://data.medra.org https://openlibrary.org
```

JaLC is still untested.
