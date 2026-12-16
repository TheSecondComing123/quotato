# 0022 Scan clips

Status: built 2026-12-16 (V9 item 4, the clip half). The sample project is separate.

## Why

Many NHD primary sources are scans: a newspaper, an archive card. A scanned page has no text to select, so today the student can only type a note. A clip keeps the picture of the part they quote, next to what they say it reads.

## How it works

- **Where:** the bar on a scanned page, "This page is a picture, so text can't be selected", gains "Clip a region" beside "Type a note".
- **The drag:** it happens in the reader frame, which owns the page. `ToReader { type: 'clip', on }` turns it on; one drag ends it. The frame draws the page's region again at `CLIP_SCALE` (2 pixels a PDF unit, 144 dpi) on white, whatever the zoom, so a clip doesn't depend on the screen it was made on. It posts `{ type: 'clipped', page, rect, png }` with the bytes transferred. `rect` is `[left, top, right, bottom]` in PDF units from the page's top left as the page shows (rotation applied).
- **The app treats the bytes as untrusted** (`parseFromReader`): a page, a four-number rectangle, an `ArrayBuffer` that passes `pngSize` (signature, IHDR first, IEND last, at most 8 MB, each side 1 to 4096 pixels), and a picture whose size is the rectangle times `CLIP_SCALE` within one pixel. A frame that lies about the resolution is refused.
- **The note:** the student types what the clip says. That is `evidence.quote`, so Copy with citation, the checks and the bibliography treat it like any quote. The note also gets `evidence.clip { page, rect, image }` and `PageSelector`, like a typed note from a scanned page.
- **Display:** an `<img>` from a blob URL (`ClipImage.svelte`; the app policy's `img-src` already has `blob:`) above the quote on the Notes card and on Read's card for the page.

## Where the picture lives

`evidence.clip.image` is a `BlobRef` (`mime: 'image/png'`), stored by SHA-256 in the browser's files like a PDF.

- **`evidence.blob` stays the PDF** the note is from. Page confirm, replacing a file, re-anchoring, Next up's unread files and Q004 all key on it, so a note whose `blob` pointed at the picture would stop following its PDF's page numbering.
- **Not in `source.blobs`.** There it would list under the source's files, offer Read on a PNG, and show as an unread file in Next up. The cost is one gathering function: `refsOf` (now in `packages/core/src/file/backup.ts`) reads each source's files and each note's clip picture, tombstoned records included, as a backup is the exact snapshot.

Everything downstream goes through those references, so nothing else changed:
- **Backup:** `exportBackup` and `buildBackup` gather the bytes by reference. The importer's `checkDoc` collects the clip references with the sources', and `checkFile` checks each `blobs/<sha>` against its hash and size, and a `image/png` reference's bytes against `pngSize`. The note schema requires `mime: 'image/png'`; a reference over 8 MB fails the schema.
- **Folder storage:** the references are in the folder snapshot, so the picture is written once to `attachments/<sha>` and read back by the same check.
- **Merge:** `checkMerged` sees the clip references, so a merged project must still fit and pass.

## The 300 MB budget

Like an attached file: `backupRoom` says how much room is left, and a clip with its reference (4,096 bytes of slack) that doesn't fit is refused with "There isn't room for this clip in the project's backup, which holds 300 MB: X MB left." It's checked when the crop arrives, so nothing is typed for a clip that can't be kept, and again at Save, in the same line as attachments (`inLine`), so a clip and a file picked together can't both take the last room.

## Not done

- The clipped region isn't marked on the page.
- A clip can't be edited or re-cropped; the note can be deleted and the region clipped again.
- Clipping is offered only on a page with no text layer.
- The printed project (Print) shows the transcription, not the picture.
- No version bump: an older build keeps a clip's reference on the note but not its picture.
