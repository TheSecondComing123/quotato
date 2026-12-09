# 0007 Decisions from the PoC review (D1 to D17)

Status: accepted

## Context

The 2026-12-08 review of the design doc and the S1 spikes produced decisions D1 to D17. Their text and reasons live in the PRD's Decisions table, which stays the single source; this record says where each one shows up so code review can check it.

## Decisions and where they apply

| ID | Short form | Where it applies |
| --- | --- | --- |
| D1 | Appetites in focused hours, no dates; re-scope note past 2x | `docs/poc-plan.md` milestone headers |
| D2 | Reader is an opaque-origin sandboxed iframe on the app's host | `apps/reader` builds into `apps/web/static/reader/`; decision 0005 |
| D3 | Style fixes are a tracked patch on the vendored style | M1 `cite.worker` build |
| D4 | Holdout gates false flags, fixtures gate recall | `packages/fixtures/holdout/`, M4 |
| D5 | One writer per project by Web Lock; no live follow, purge or blob GC | `apps/web/src/lib/storage/project.svelte.ts` |
| D6 | Mouse-first; shortcuts are accelerators | every UI milestone |
| D7 | Checkpoint at the end of M3 | `docs/poc-plan.md` |
| D8 | Crossref `/transform` with `Accept` and `mailto`, doi.org fallback | M1 `lookup.worker`; decision 0002 |
| D9 | Lookups in their own lazy `lookup.worker` | M1; decision 0001 |
| D10 | `yjs` pinned exactly | `packages/core` and `apps/web` pin `yjs` 13.6.33; `y-indexeddb` 9.0.12 is pinned too, since the read-only snapshot reads its `updates` store |
| D11 | Quick cite writes to an auto-created project | M1 / M2 |
| D12 | No fractional indexing; lists sort by UUIDv7 id | `packages/core/src/model/ydoc.ts` (`listNotes`, `listSources`); `id.ts` keeps ids made in the same millisecond in order |
| D13 | The checkpoint never lowers a gate | checkpoint |
| D14 | Chicago 17, not 18 | `StyleId` in `packages/core/src/model/types.ts` |
| D15 | Goldens from free official examples | `packages/fixtures/golden/` |
| D16 | Keep a style fork; per-style claim; post-render steps CSL can't express | M1 `cite.worker`; decision 0003 |
| D17 | `connect-src` as S1b measured; `data.medra.org` only after a recorded hop | M1; decision 0002 |

## Consequences

A change to any decision edits the PRD row first, then this table.
