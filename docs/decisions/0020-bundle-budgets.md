# 0020 Bundle budgets

Status: accepted. Replaces the "app shell" entry (0008) and the `lookup.worker` limit (0001); `cite.worker` stays at 0001's bar.

## Why

V10 says "`size-limit` budgets rechecked". On main `pnpm size` failed: "app shell" was 259.65 kB gzip against 120 kB, a limit set on 2026-12-09 (2b77412) when the app was a PoC. The entry summed all 47 route chunks, so it counted code no page downloads at first load (the RIS and BibTeX import, 46.9 kB, only runs when a file is imported) and said nothing about what a student waits for. 0001 says going over a budget needs a new decision record: this is it, and it changes what the budgets measure.

## How it was measured

- Sizes are gzip level 9 summed per file, which is what size-limit counts (my sum of the 47 files matched its 259.65 kB). Workers are separate files.
- A first load is what a page downloads before it shows: its entry (`start`, `app`, `payload`), the layout node, its own node and every script they import statically. SvelteKit writes exactly that list as `modulepreload` links into each prerendered page; the budgets read it from there.
- By module: a build with `build.sourcemap` on (set for the run, not committed), each minified byte attributed to its source file through the map, and a chunk's gzip split by those shares. Throwaway scripts outside the repo. Svelte output, the icons' SVG strings and the CommonJS wrappers have no map, so they show as unmapped; the shares are approximate, the chunk sizes are exact.

## What the 259.65 kB was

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
| Start (`/`) | 25 | 158.28 | 26 | 141.11 |
| Project home (`/p/`) | 28 | 157.07 | 29 | 141.15 |
| Sources | 34 | 172.15 | 35 | 155.00 |
| Read | 28 | 171.32 | 29 | 154.17 |
| Notes | 30 | 164.47 | 31 | 147.31 |
| Bibliography | 33 | 159.97 | 34 | 144.04 |
| Print | 28 | 154.94 | 29 | 139.01 |

Twenty files, 127.07 kB, are in every page's first load: Yjs, the doc model, the strings and the icons (49.92), the Svelte runtime (22.22), DOMPurify with the page-agnostic code (17.22), SvelteKit (14.27), the folder and backup code with fflate (12.10), and 15 small ones (11.3, with the three entries and the root layout). On top of that a page adds its own node and the chunks only it shares: Start 14.0, project home 14.1, Print 11.9, Bibliography 17.0, Notes 20.2, Read 27.1, Sources 27.9. A project page is the project layout (node 2, 6.2 kB) plus its screen's node.

Workers download separately, when a page first needs them, and have their own limits: `cite.worker` 119.5 kB, `backup.worker` 46.4, `checks.worker` 4.7, `lookup.worker` 6.1. Every page calls `sourceList`, which starts `cite.worker` and `checks.worker`, so what a student fetches to start working is the page plus about 124 kB of workers, all of it precached by the service worker (0017) for the next visit.

## What was waste

Each is one commit, with the numbers it moved (Start first load, gzip):

- **The schema validators loaded on every page** (158.28 to 146.31 kB, the same 12.2 kB off every page). `checkDoc` validates a doc against four JSON Schemas with generated Ajv code (152 kB minified, 12.15 kB gzip). The main thread calls it only when a merge is checked, but it sat in `file/backup.ts` next to `backupSize` and `summarize`, which every page needs, and the generated file's top-level `new RegExp` calls count as side effects, so no bundler could leave it out. `checkDoc` moves to `file/check.ts` (the app version check it shares with the manifest check, to `file/version.ts`), a merge imports it when it runs, and `@quotato/core` declares `"sideEffects": false` (no core module is imported for its effects; the two with top-level statements, `cite/render.ts` and `sources/import.ts`, are imported for their exports). The validators are now their own 12.15 kB chunk, fetched on the first merge; the service worker caches it with the rest. The backup worker keeps its own copy, which it needs.
- **The checks loaded on the main thread** (146.31 to 144.33 kB, project home 145.09 to 141.31). `SUGGEST` was computed from the list of checks, so the page imported all ten checks to ask which codes are suggestions, though they run in `checks.worker`. The four codes are listed in `checks/engine.ts` and a test holds the list to the checks' own levels. `lookup.worker` fell from 8.07 to 6.11 kB for the same reason.
- **Parsing a name or a date loaded the lookup rules** (144.33 to 141.28 kB; Start, Notes, Read and Sources). The forms and the paste parser use `parseName` and `parseDate`, which lived in `sources/ingest.ts` beside `ingest`, and `ingest` imports the platform check and the field tables. Chunks hold whole modules, so all of that rode along. They move to `sources/parse.ts`.
- **Two icons nothing uses** (141.28 to 141.11 kB): `caret-right` and `floppy-disk`.

Together the first loads fell 15.9 to 17.2 kB (10 to 11%): Start 17.17, project home 15.92, Sources 17.15, Read 17.15, Notes 17.16, Bibliography 15.93, Print 15.93.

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
| first load: Start | 141.11 | 150 | 8.89 (6.3%) |
| first load: project home | 141.15 | 150 | 8.85 (6.3%) |
| first load: Sources | 155.00 | 165 | 10.00 (6.5%) |
| first load: Read | 154.17 | 165 | 10.83 (7.0%) |
| first load: Notes | 147.31 | 155 | 7.69 (5.2%) |
| first load: Bibliography | 144.04 | 155 | 10.96 (7.6%) |
| first load: Print | 139.01 | 150 | 10.99 (7.9%) |
| all scripts | 257.74 | 275 | 17.26 (6.7%) |
| cite.worker | 119.51 | 250 | 130.49 |
| backup.worker | 46.43 | 55 | 8.57 (18%) |
| lookup.worker | 6.11 | 10 | 3.89 |
| checks.worker | 4.70 | 8 | 3.30 |

- A page's limit is its measure plus at least 5%, rounded up to the next 5 kB. Each page has its own, so a heavy screen can't spend a light one's room. A screen over its limit needs a new decision record, as 0001 says.
- "All scripts" is the old "app shell" without its pretence: it holds the lazy chunks too (the import, the validators), so growth hidden behind a dynamic import still shows. Its limit is 275 kB.
- `cite.worker` stays at 250 kB, the bar from 0001 (119.5 kB measured).
- The three small workers are now measured, with about 4 kB of room, because a regression there is a library coming back. `lookup.worker` goes from 30 to 10 kB: 0001 set 30 for the 21.6 kB it had with Citation.js, and it no longer bundles it.

## Checks

- `pnpm build && pnpm size`: all twelve entries pass (the table above). `node scripts/check-frozen.mjs` passes.
- Typecheck, stylelint and the unit tests pass (three property tests hit their 5 s limit in a full parallel run on a loaded machine and pass alone); `core` has a new test that holds `SUGGEST` to the checks' own levels. `biome check` flags only `.github/workflows/ci.yml`'s quote style, from the commit this branch is based on; main fixed it in cfc2611.
- The Chromium e2e suite on the final build: 161 passed, 2 skipped (the backup fixtures generator), 1 failed. `e2e/offline.test.ts` passes. No e2e merges offline: the validators' chunk is covered because the service worker precaches every file in `immutable` (0017). The failure is the first test in `e2e/folder.test.ts`: it polls the folder's contents with `expect.poll`'s 5 s limit, and each poll serializes the PDF as a number array, which takes 3 to 9 s on a loaded machine. The same test fails the same way on the commit before these changes; the first write itself takes 45 to 115 ms on both. With the limit raised to 90 s the whole file passes.
- Firefox and WebKit, the specs in `playwright.config.ts`'s lists (anchoring, backup, bibliography, flow, imports, notes, print, reader, shell, start, urls): 204 passed, 1 skipped, 1 failed (`shell.test.ts` "a project storage refuses to open", WebKit), which passes 3 of 3 alone.
