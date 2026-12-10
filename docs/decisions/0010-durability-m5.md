# 0010 Durability (M5)

Status: accepted (the real-Safari At risk check is manual and still open, as is the clean timing rerun)

## Context

M5 builds the `.quotato` backup from the design doc ("Yjs schema and `.quotato` file", badge table) to the PRD's R12 to R15, and is the gate for H4. Before building, the design calls went to a Codex critique (`.runs/2026-12-09-m5-design/`): 19 points, 17 taken, 2 declined, listed there in `decisions.md`.

## What was built

- `packages/core/src/file/zip.ts`: reads an untrusted zip from its central directory. Every entry's local header must agree with the directory (name, flags, method, sizes, CRC, data descriptor when present). Entries must start at byte 0 and follow each other with no gap or overlap up to the directory. The caps are checked on the directory's stated sizes before anything is inflated. Each entry's real output must then equal its stated size and CRC-32, and inflating stops the moment output passes the stated size. ZIP64, encryption, multi-disk, methods other than stored and deflate, and names off the allowlist are refused.
- `packages/core/src/file/backup.ts`: the format, the import checks and the exporter. Import runs in this order:
  1. manifest, before decoding
  2. `applyUpdateV2` into a fresh doc
  3. reject if `pendingStructs` or `pendingDs` is set
  4. a structural walk (documented paths hold `Y.Map` / `Y.Text`, everything else plain JSON, map key = record id = `csl.id`, a note's source exists)
  5. the JSON Schemas on each record as the app reads it
  6. the effective `minClientVersion`
  7. the R4 markup rule (every CSL string equals `sanitize` of itself)
  8. blob and page-text hashes and sizes against their references

  The exporter writes every entry stored and then runs the importer on its own bytes. The download starts only if the re-read project's summary equals the one it was built from.
- `packages/core/src/file/badge.ts`: the R14 badge as a pure function.
- `scripts/gen-schema.mjs`: the schemas become standalone validators at build time, because the app's CSP has no `unsafe-eval` and ajv compiles with `new Function`. Even in ESM mode, ajv's output `require`s its code-point length helper, so the script inlines it and fails the build if any other `require` appears. ajv stays a dev dependency.
- `apps/web`:
  - **Workers.** `lib/workers/backup.worker.ts` runs one job per worker. The worker posts `applying` before any Yjs update is applied, and `lib/backup.ts` terminates it 10 s later (F014).
  - **Back up.** It reads the file references with the snapshot, before any await, so a file attached during the export can't make the backup fail its own check. The badge's edit count after the backup is the edits made since the snapshot.
  - **Open a backup.** It restores when no project here has the id, and otherwise opens as a copy under a new UUIDv7. It holds the project's Web Lock and rechecks the id, then writes files before the doc. The doc is written through y-indexeddb, read back, and its snapshot compared. On any failure it deletes the database and the project's files.
  - **Home and project page.** Home's "Open a backup" is live, and the project page shows the badge with a Back up button.
  - **Persistence.** `navigator.storage.persist()` runs on the first save; its answer is kept in `localStorage` (`quotato:persist`), along with the backup record per project.

F0xx codes are listed in `packages/core/src/errors.ts`. Each has its own sentence in `strings.ts`.

## Where it differs from the plan or design

1. **Nothing is deflated.** If the exporter deflated repetitive notes, it could exceed the importer's 20:1 cap and refuse its own backup. Stored entries can't, and the PDFs that make up most of a backup don't shrink anyway.
2. **fflate's streaming `Unzip` isn't used.** It finds the end of a descriptor-terminated entry by scanning for a signature the data can contain, and checks no CRC. The reader above uses fflate's `Inflate` only.
3. **The ratio is checked on stated sizes against the file's size**, not on bytes pushed so far. A count of pushed bytes depends on chunk size, so a valid file at exactly 20:1 could fail. Stated sizes are exact, and the size check above holds them to the truth.
4. **A newer backup is refused (F009), not opened read-only.** The PoC has no read-only import path; that's v1.
5. **No MIME sniffing or name rewriting.** Rewriting `mime` or `name` would change the restored doc, which must equal the backup. File bytes only ever reach the sandboxed reader, and names render as escaped text.
6. **Missing page text is allowed.** The reader re-extracts with the same pinned extractor and checks the hash against the reference (M3). The exporter always includes the stored page text.
7. **Two earlier gaps closed first** (commit f644958):
   - The manual form stored typed text unescaped, skipping R4's escape-at-ingest. Its own backup would then have failed the markup rule. The form now escapes like the other ingest paths and unescapes for display; escaped and raw text render the same in both styles.
   - The note schema capped stored quotes at 5,000 characters, the reader's per-message cap, but typed notes have no cap. The stored-note schema now has none; the 50 MB doc cap bounds it.
8. **pnpm pins fflate 0.8.3, not 0.8.4.** 0.8.4 was two days old.

## H4 (durability): pass

`e2e/backup.test.ts` runs in Chromium, Firefox and WebKit:
- Six highlights go on the Joule fixture, one source field is edited, and one note is deleted.
- Back up downloads `Reading.quotato`, and the badge turns Backed up.
- A new, empty browser context restores the file through "Open a backup".
- The summary must be equal: state vector, delete set, every record including the tombstone, and every file and page-text hash.
- The edited title shows, and the deleted note doesn't.
- Each of the five live highlights covers at least 90% of its words with at most 10% excess.
- Opening the same file again makes a copy.

All three engines pass, both tests each, and the full browser suite (44 tests) passes with them.

Checked by mutation, since every first run passed:

| Planted bug | Caught |
| --- | --- |
| Restore drops page text | yes, in e2e |
| Restore changes a record | yes, in e2e |
| CRC check removed | yes, in unit tests |
| Pending check removed | yes |
| Markup rule removed | yes |
| Total cap off by one | yes |
| Ratio cap off by one | yes |
| Local-name check removed | yes |

## Hostile corpus and boundaries: pass

23 tests in `packages/core/src/file/backup.test.ts`. Each of these is rejected with its own code:
- not a zip, or cut short (F001)
- a zip that isn't a backup (F001)
- corrupt: a changed byte, bad deflate, a disagreeing local header, or junk before the first entry (F002)
- encryption, ZIP64 or bzip2 (F007)
- traversal, absolute paths, a backslash, an unknown name, or a duplicate name (F008)
- an update missing its dependencies, or garbage in `doc.yjs` (F011)
- a wrong style, an orphan note, a plain-object `csl`, or a manifest id that differs (F012)
- `<img onerror>`, `<svg onload>` or a raw `&` in a CSL field (F013)
- a newer format or newer `minClientVersion`, in the manifest or in `meta` (F009)
- a tampered file or page text (F010)

A 50 MB deflated bomb is refused before anything is inflated (F006). Every cap passes at its limit and fails one over: total, doc and entries with small limits, plus the real caps for 5,000 entries, exactly 300 MB unpacked, and exactly 20:1.

The 300 MB test peaks near 2 GB of memory and takes about 12 s. It first flaked because a fresh doc's random client id changed the encoded size between tries; it now uses a fixed id.

## Not verified

- **Real Safari** should show At risk (R14's manual check). M6's Safari run covers it.
- **Firefox's `persist()` prompt** wasn't seen in Playwright.
- **An edit made while a backup is verifying** isn't tested. The code counts it from the snapshot baseline.
- **The timing tests (paste, lateness)** weren't re-measured; the machine was under load from Zoom and Xcode throughout.
