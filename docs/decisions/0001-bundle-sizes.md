# 0001 Bundle sizes for cite.worker and lookup.worker

Status: accepted

## Context

Spike S1a. `cite.worker` holds citeproc, the MLA 9 and Chicago 17 styles and the `en-US` locale, and must be under 250 kB gzip. `lookup.worker` holds Citation.js with the DOI and ISBN plugins and has no bar yet; this number sets its budget.

## What we measured

- Spike code: `spikes/s1ac/` (git-excluded, throwaway). `pnpm build` runs `precompile.mjs`, then one Vite build per worker.
- Versions, pinned exactly: citeproc 2.5.0, @citation-js/core 0.9.0, @citation-js/plugin-doi 0.9.0, @citation-js/plugin-isbn 0.5.0, vite 8.4.2 (Rolldown, default minifier), typescript 7.0.2. Node 25.9.0, pnpm 10.28.1.
- Build: ES module output, `minify: true`, `target: es2022`, one file per worker, sourcemaps on.
- Styles and locale are parsed at build time with `CSL.parseXml` into citeproc's JSON form and bundled as object literals. Checked at runtime: rendering with both styles calls `CSL.parseXml` 0 times (citeproc takes the JSON object path).
- Gzip: `gzip -9 -c file | wc -c` and `gzip -c file | wc -c` (level 6), macOS gzip, on the built file.
- Breakdown: each minified byte attributed to its source file through the sourcemap (`sizes.mjs`). Vite emits no map for JSON modules, so the styles and locale show up as unmapped; their share is cross-checked by gzipping each JSON file on its own.

## Result

| Bundle | Minified | gzip -9 | gzip default |
| --- | --- | --- | --- |
| `cite.worker.js` | 683,700 B | 116,642 B (114 kB) | 117,688 B (115 kB) |
| `lookup.worker.js` | 62,342 B | 22,069 B (21.6 kB) | 22,072 B (21.6 kB) |

`cite.worker` passes: 117 kB against a 250 kB bar, 47% of it.

What dominates:

- `cite.worker`: citeproc is 364 kB of the 683 kB minified (55%). The three JSON files are the other 302 kB (45%), of which Chicago 17 alone is 258 kB. Gzipped on their own, the JSON files are 13.4 kB (Chicago 17), 4.4 kB (en-US), 4.1 kB (MLA 9), about 22 kB together, so citeproc is roughly 95 kB of the gzipped bundle. The JSON form gzips smaller than the source XML (Chicago 17 XML is 25.0 kB gzip -9), since comments and the info block drop out.
- `lookup.worker`: no single dominant module. Largest are @citation-js/name input parsing (13.7 kB, 22%), core CSL input (5.4 kB), the browser shim for `sync-fetch-undici` (5.0 kB) and core's input parser (3.7 kB).

## Decision

- `cite.worker` ships as built: citeproc plus build-time JSON styles and locale. No XML parser work at runtime.
- `lookup.worker` budget: 30 kB gzip (21.6 kB measured plus room for the normalization rules in derived.json). Over 30 kB needs a new decision record.
- `cite.worker` budget stays 250 kB gzip; at 117 kB there is room for a third style or a patched style without a rethink.

## Follow-ups

- citeproc's XML parser and DOM paths still ship (single CommonJS file, no tree shaking). Not worth cutting at 117 kB.
- `sync-fetch-undici` ships into the browser bundle only because core imports it for sync fetch; check in M1 whether we can avoid the sync path entirely.
- Engine construction takes about 20 ms per Chicago 17 engine in Node; cache one engine per style in M1 instead of building one per request as the spike does.
