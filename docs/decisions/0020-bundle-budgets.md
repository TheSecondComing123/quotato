# 0020 Bundle budgets

Status: accepted. Replaces the "app shell" entry (0008) and the `lookup.worker` limit (0001); `cite.worker` stays at 0001's bar.

## Why

V10 says "`size-limit` budgets rechecked". On main `pnpm size` failed: "app shell" was 259.65 kB gzip against 120 kB, a limit set on 2026-12-09 (2b77412) when the app was a PoC. The entry summed all 47 route chunks, so it counted code no page downloads at first load (the RIS and BibTeX import, 46.9 kB, only runs when a file is imported) and said nothing about what a student waits for. 0001 says going over a budget needs a new decision record: this is it, and it changes what the budgets measure.

## How it was measured

- Sizes are gzip level 9 summed per file, which is what size-limit counts (my sum of the 47 files matched its 259.65 kB). Workers are separate files.
- A first load is what a page downloads before it shows: its entry (`start`, `app`, `payload`), the layout node, its own node and every script they import statically. SvelteKit writes exactly that list as `modulepreload` links into each prerendered page; the budgets read it from there.
- By module: a build with `build.sourcemap` on (set for the run, not committed), each minified byte attributed to its source file through the map, and a chunk's gzip split by those shares. Throwaway scripts outside the repo. Svelte output, the icons' SVG strings and the CommonJS wrappers have no map, so they show as unmapped; the shares are approximate, the chunk sizes are exact.

## What the 259.65 kB was

Measured on the main of the day (259.65 kB). Main has grown since, to 268.53 kB over 49 files, and the first-load and worker numbers below are on that main; the chunk list is the earlier build's, which is the same shape.

The 47 chunks, largest first (before any change):

| Chunk | gzip | Holds | In a first load |
| --- | --- | --- | --- |
| `BFMpYBHR` | 50.10 | Yjs 60 kB minified, lib0, the doc model, `strings.ts` (26 kB), 48 icons (27 kB), project storage | every page |
| `D5JLJaWl` | 26.80 | Citation.js core, name, date, RIS, the `sync-fetch-undici` shim | none (lazy, a file import) |
| `DcNgX_Zr` | 24.89 | the generated schema validators (152 kB of its 185 kB), fflate, folder and backup code | every page |
| `VGyFShZR` | 22.22 | Svelte runtime | every page |
| `CK-5kJVW` | 20.99 | DOMPurify (30 kB), the checks, `sources.svelte.ts`, quick cite | every page |
| `DXt2tYvD` | 20.07 | the BibTeX plugin and moo | none (lazy, a file import) |
| `gMpAilvW` | 14.27 | SvelteKit client, devalue | every page |
| nodes 8, 9, 6, 2, 3, 5, 4, 7 | 13.92, 9.90, 6.25, 6.20, 6.09, 4.78, 4.37, 2.00 | Read, Sources, Notes, project layout, Start, Bibliography, project home, Print | one page each (2 on every project page) |
| about 25 small chunks | about 32 | shared pieces of the above | most pages |

48.9 kB of the 259.65 is in no page's first load: the file import (46.9), the Cite export (1.1) and the error page (0.9).

## What each first load downloaded, and downloads now

| Page | Files before | Before | Files now | Now |
| --- | --- | --- | --- | --- |
| Start (`/`) | 26 | 166.52 | 27 | 148.47 |
| Project home (`/p/`) | 28 | 160.79 | 29 | 143.33 |
| Sources | 34 | 176.15 | 35 | 158.17 |
| Read | 30 | 176.91 | 31 | 158.23 |
| Notes | 31 | 168.87 | 32 | 150.17 |
| Bibliography | 33 | 164.13 | 34 | 147.33 |
| Print | 28 | 158.70 | 29 | 141.21 |

Twenty files, 129.07 kB, are in every page's first load: Yjs, the doc model, the strings and the icons (49.92), the Svelte runtime (22.22), DOMPurify with the page-agnostic code (17.22), SvelteKit (14.27), the folder and backup code with fflate (12.10), and 15 small ones (11.3, with the three entries and the root layout). On top of that a page adds its own node and the chunks only it shares: Start 19.4, project home 14.3, Print 12.1, Bibliography 18.3, Notes 21.1, Read 29.2, Sources 29.1. A project page is the project layout (node 2, 6.2 kB) plus its screen's node.

Workers download separately, when a page first needs them, and have their own limits: `cite.worker` 126.1 kB, `backup.worker` 47.6, `checks.worker` 5.3, `lookup.worker` 6.2 (8.8 on main). Every page calls `sourceList`, which starts `cite.worker` and `checks.worker`, so what a student fetches to start working is the page plus about 132 kB of workers, all of it precached by the service worker (0017) for the next visit.

## What was waste

Each is one commit, with the numbers it moved (Start first load, gzip):

- **The schema validators loaded on every page** (158.28 to 146.31 kB, the same 12.2 kB off every page). `checkDoc` validates a doc against four JSON Schemas with generated Ajv code (152 kB minified, 12.15 kB gzip). The main thread calls it only when a merge is checked, but it sat in `file/backup.ts` next to `backupSize` and `summarize`, which every page needs, and the generated file's top-level `new RegExp` calls count as side effects, so no bundler could leave it out. `checkDoc` moves to `file/check.ts` (the app version check it shares with the manifest check, to `file/version.ts`), a merge imports it when it runs, and `@quotato/core` declares `"sideEffects": false` (no core module is imported for its effects; the two with top-level statements, `cite/render.ts` and `sources/import.ts`, are imported for their exports). The validators are now their own 12.15 kB chunk, fetched on the first merge; the service worker caches it with the rest. The backup worker keeps its own copy, which it needs.
- **The checks loaded on the main thread** (146.31 to 144.33 kB, project home 145.09 to 141.31). `SUGGEST` was computed from the list of checks, so the page imported all ten checks to ask which codes are suggestions, though they run in `checks.worker`. The four codes are listed in `checks/engine.ts` and a test holds the list to the checks' own levels. `lookup.worker` fell from 8.07 to 6.11 kB for the same reason.
- **Parsing a name or a date loaded the lookup rules** (144.33 to 141.28 kB; Start, Notes, Read and Sources). The forms and the paste parser use `parseName` and `parseDate`, which lived in `sources/ingest.ts` beside `ingest`, and `ingest` imports the platform check and the field tables. Chunks hold whole modules, so all of that rode along. They move to `sources/parse.ts`.
- **Two icons nothing uses** (141.28 to 141.11 kB): `caret-right` and `floppy-disk`.

Together the first loads fell 16.8 to 18.7 kB (10 to 11%) against main: Start 18.05, project home 17.46, Sources 17.98, Read 18.68, Notes 18.70, Bibliography 16.80, Print 17.49. The per-commit numbers in the log were measured on the main before the rebase; main's own growth since (parse and checks changes, Q011, clip images) is in both columns. All scripts barely moves (268.53 to 266.76) because the validators still ship, as a lazy chunk.

## What stays, and why

- **Yjs, lib0, the doc model** (about 26 kB): a page reads the project from its doc.
- **DOMPurify** (12.1 kB): every page shows citation HTML through `SafeCitationHtml`; it stays on that path (decision 0005's rule stands).
- **Svelte and SvelteKit** (22.2 and 14.3 kB, devalue 4 of it): the framework.
- **Strings and icons** (about 8.4 and 7.5 kB): one object and one icon set, used by every page. Nine `strings.ts` keys are unused (about 0.1 kB); left alone, since every change touches that file.
- **fflate** (3.8 kB): the folder file is zipped on the main thread. Taking it out means a lazy import in the folder write path (0018), which is mid-change; not worth 3.8 kB now.
- **The file import** (46.9 kB): already lazy. It stays out of every first load.

## The budgets

Entries are in `.size-limit.mjs`, which reads each page's `modulepreload` list from the build, so a new shared chunk or a moved import is counted without editing a glob. A page whose list can't be read fails as a missing file.

| Entry | Measured | Limit | Headroom |
| --- | --- | --- | --- |
| first load: Start | 148.47 | 160 | 11.53 (7.8%) |
| first load: project home | 143.33 | 155 | 11.67 (8.1%) |
| first load: Sources | 158.17 | 170 | 11.83 (7.5%) |
| first load: Read | 158.23 | 170 | 11.77 (7.4%) |
| first load: Notes | 150.17 | 160 | 9.83 (6.5%) |
| first load: Bibliography | 147.33 | 155 | 7.67 (5.2%) |
| first load: Print | 141.21 | 150 | 8.79 (6.2%) |
| all scripts | 266.76 | 285 | 18.24 (6.8%) |
| cite.worker | 126.06 | 135 | 8.94 (7.1%) |
| backup.worker | 47.63 | 55 | 7.37 (15%) |
| lookup.worker | 6.24 | 10 | 3.76 |
| checks.worker | 5.25 | 8 | 2.75 |

- A page's limit is its measure plus at least 5%, rounded up to the next 5 kB. Each page has its own, so a heavy screen can't spend a light one's room. A screen over its limit needs a new decision record, as 0001 says.
- "All scripts" is the old "app shell" without its pretence: it holds the lazy chunks too (the import, the validators), so growth hidden behind a dynamic import still shows. Its limit is 285 kB.
- `cite.worker` was held at 0001's 250 kB, which was 124 kB above what it weighs and so caught nothing; it follows the same rule now (135 kB). 0001's 250 kB bar for the design stays the ceiling any new decision starts from.
- The three small workers are now measured, with about 4 kB of room, because a regression there is a library coming back. `lookup.worker` goes from 30 to 10 kB (the two small workers take about 3 to 4 kB of room, not the rule's 5 kB steps): 0001 set 30 for the 21.6 kB it had with Citation.js, and it no longer bundles it.

## Checks

- `pnpm build && pnpm size`: all twelve entries pass (the table above). `pnpm check` (biome, stylelint, typecheck, 1012 unit tests) and `node scripts/check-frozen.mjs` pass; `core` has a new test that holds `SUGGEST` to the checks' own levels.
- Chromium e2e after rebasing onto the current main: `offline.test.ts` and `backup.test.ts` (15 tests, which include the merge specs that run `checkMerged` through the lazy import) pass. The service worker precaches every file in `immutable` (0017), the validators' chunk included. A merge whose chunk can't load (a tab left on a release a deploy removed) comes back as F015, not an exception.
- Before the rebase the full Chromium, Firefox and WebKit suites ran on this change. The only failure that was not load was none: `folder.test.ts`'s first test polls with a 5 s limit over a PDF serialized as a number array and fails the same way on the base commit, and passes with the limit raised.
