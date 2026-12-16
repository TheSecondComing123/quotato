# 0018 Folder storage

Status: built 2026-12-15, except FileSystemObserver (deferred) and the owner's check on a managed Chromebook (VS step 1). Revised after a Codex critique (20 points, 19 taken, 1 in part; `.runs/2026-12-15-folder-storage/decisions.md`). Supersedes VD5 and the download half of R14.

## Why

The owner, on the current storage: the "This browser may delete it" warning shows everywhere, backups are a chore, and it's unclear where the work is.

All three come from one fact: projects live only in IndexedDB, in one browser profile on one machine.
- **Chrome decides `persist()` silently**, from bookmarks, engagement, an installed app or notifications, and denies everything else ([web.dev](https://web.dev/articles/persistent-storage), [blink-dev](https://groups.google.com/a/chromium.org/g/blink-dev/c/nAM3o4NSMsI)). So a fresh visitor can see At risk on a project made a minute ago.
- **A managed Chromebook can wipe the browser at sign-out** whatever `persist()` says (VD11).
- **R14 asks for a verified download every 24 h or 50 edits.** "Keep a file updated" (VD5) helps, but it works per project, starts from a backup button, and the badge still reads as backup bookkeeping.

## Decision

**On Chromium (Chrome, Edge, ChromeOS), projects live in a folder the student picks.** The browser's copy becomes a working cache.
- **The folder is asked for once,** from a sheet that says why: "Where should your projects live?". On ChromeOS the sheet points at Google Drive › Quotato.
- **The handle is kept** in `quotato-handles` under `folder`.
- **Badge:** "Saved to your folder", "Saving…", "Not in your folder yet" (a write is due, or the permission needs a click, with the button), or the failure. It shows no backup dates, no 24 h or 50-edit reminder, and no orange on a healthy project.

**On Safari and Firefox,** which oppose the API and don't ship `showDirectoryPicker` ([caniuse](https://caniuse.com/mdn-api_window_showdirectorypicker), [web-features](https://web-platform-dx.github.io/web-features-explorer/features/file-system-access)), projects stay in the browser.
- **The badge is neutral** ("In this browser") and warns only on a real risk:
  - **Safari, not installed:** it deletes a site's data after 7 days without a visit.
  - **A quota error.**
- **The Safari install advice says the catch.** An app added to the Dock or Home Screen has its own storage and starts empty, so the advice is: Download a copy, add to Dock, then open the copy there. Today's badge text skips this and would strand a student's projects.
- **"Download a copy"** moves to the project menu as a plain export, with no reminder.

**Neutral badge on Chromium too,** when the student keeps projects in the browser, or when an admin blocks file writes (`DefaultFileSystemWriteGuardSetting` = 2, `FileSystemWriteBlockedForUrls`): the picker or the write throws, and the app falls back to browser storage.

**ChromeOS is the exception.** A folder can't be told apart from a Drive folder, since a handle has no path. So VD11's sign-out warning stays until the student both:
- confirms "This folder is in my Google Drive"
- and has a project written to it.

## The folder

```
Quotato/
  Brown v. Board/
    3f2a9c.quotato        this browser's copy of the project
    81d07e.quotato        the school Chromebook's copy
  Iodized salt, 1924/
    3f2a9c.quotato
  attachments/
    <sha256>              PDF and file bytes, written once
    <sha256>.e1.json      page text, written once
```

- **Each browser writes only its own file,** named by a random device id kept in this browser, and reads everyone's.
  - **Why per-device files:** reading a shared file before writing it can't stop two devices overwriting each other through Drive's sync. Files with one writer each can't be overwritten by anyone else.
  - **Reading:** a project is the Yjs merge of every `.quotato` file in its folder whose `manifest.projectId` matches. Each device's file holds the whole document as that device last saw it, so any one file is enough to restore from. Old devices' files stay. They are doc-only and small, and every newer file already contains them.
  - **Drive conflict copies:** a "[Conflict]" copy only appears if one device writes twice faster than Drive syncs. It is read like any other file and left in place, and v1 never offers to delete it.
- **A project file is today's `.quotato` format without `blobs/` and `pagetext/`,** plus `"storage": "folder"` in the manifest.
  - **Attachments** live once in `attachments/`, shared by every project and device, and are checked by hash on read as restore does now.
  - **Rewrites stay small:** a 300 MB project with PDFs doesn't re-upload 300 MB to Drive on every save.
  - **"Download a copy"** still builds the full single-file backup.
  - **Opening a folder file through "Open a backup"** says it is part of a Quotato folder and offers to connect the folder instead. Old `.quotato` backups keep restoring unchanged.
- **Projects are matched by `manifest.projectId`, never by name.** A project's folder is named for its title when created, with a short id suffix if a folder of that name exists. Renaming the project leaves the folder alone, because a rename on Drive reaches other devices as a delete plus a create.

## Writing

- **Who writes:** only the tab that holds the project's writer lock (D5), under the same `quotato:file:<id>` lock as today's autosave.
- **When:** 3 s after the last edit, since a doc-only write is small (today it's 30 s because every write rebuilds the PDFs).
- **Leaving early:** while a write is due, the existing leave guard holds the tab, and the badge says "Not in your folder yet".
- **Order of a write:**
  1. Write any attachment the folder lacks, then read it back and check its hash.
  2. Then write this device's project file through `createWritable` and `close()`.

  A project file is never published before the attachments it refers to.
- **Before the merged document commits,** it goes through the importer's checks and the size cap. One that fails keeps both sides: the cache as it was, every file untouched. What the other browsers wrote is offered as a copy, as merge-on-import does now.
  - **This browser's own file is left out of the copy.** It is the project as last saved here, so with it the copy would fail the same checks.
  - **A failure is told once each time the project opens.** Every focus still checks again, so a failure that clears (a merge that passes) takes its banner with it, and "Got it" holds until the project is opened again.
- **When a folder is first picked,** every browser project is written to it. Each write takes that project's writer lock with `ifAvailable`, and a project another tab holds is written by that tab.

## Reading

- **When:** on open and whenever the tab regains focus, the app rescans the project's folder and merges any file whose state vector has updates the cache lacks. `FileSystemObserver` (Chrome 133, [intent](https://groups.google.com/a/chromium.org/g/blink-dev/c/6oOaFmia2dc)) is left for later; rescanning is the path that works without it.
- **An automatic merge is sync, so it doesn't ask.** One that removed anything, such as a note deleted on the other computer, says so: "Brought in changes from another computer: 1 note removed". Deletions are tombstones, so the record still exists. The manual "Open a backup" merge keeps its preview.
- **A missing or bad attachment** leaves the cached copy in use. The project shows as incomplete, with Try again.
- **Start lists the union** of the browser's projects and the folder's. A project only in the folder shows "In your folder" and opens through restore. On a new computer, picking the same Drive folder brings every project back.
- **Start shows the folder's state**, with Connect a folder, Reconnect (the permission needs a click) and Choose another folder. Browser projects and "Open a backup" keep working while the folder is unreachable.
- The hidden Quick cite project stays in the browser only.

## Permissions

The flow follows `queryPermission()`, never assumptions about install state. From Chrome's post on persistent permissions ([developer.chrome.com](https://developer.chrome.com/blog/persistent-permissions-for-the-file-system-access-api)), Chrome 122+:
- **Installed app:** access granted once persists with no prompt. So the app also offers Install on Chromium. That needs a web app manifest and icons, which the app doesn't have yet; the V8 service worker covers the rest.
- **Tab, next visit:** the stored handle needs `requestPermission()`, and only a click can trigger it. Chrome then offers "Allow this time / Allow on every visit / Don't allow". Until the click, edits stay in the cache, and the badge and Start show Reconnect.
- **Denied or dismissed more than three times:** Chrome goes back to its one-time prompt. Reconnect keeps working, and "Keep projects in this browser" is always an option.

## What goes away

- **R14's badge:** its three states and the 24 h / 50-edit rule. `badge.ts` is rewritten, not extended.
- **Per-project "Keep a file updated"** (`pickFile`) and its "file taken" check.
- **Old storage copy:** Home's backup reminder in Next up and Start's "Back up a project to a file" footer.

Nothing has shipped to students yet (the pilot comes after v1), so there is no stored data to migrate.

## Not chosen

- **Install-first only.** The work would still live in one browser profile, a managed Chromebook can still wipe it, and "where is my work" stays unanswered. Install is kept as a second step.
- **Quiet the badge only.** It hides the risk instead of removing it.
- **Google Drive sync over the API.** It needs a Google OAuth app, `connect-src` to Google, and the student signing in. That ends local-first and private, the product's premise, and the Drive folder on ChromeOS gets most of the benefit without it.
- **One shared file per project, merged before each write.** Two devices that read before either writes both win, and Drive keeps one of them.
- **OPFS.** It sits in the same evictable bucket as IndexedDB, and the student can't see it.

## Risks

- **Unverified: the Drive folder on a real managed Chromebook.** ChromeOS shows Drive as a folder in Files, but nothing found says how `createWritable` behaves there offline or under sync lag. It is the plan's first step, done by hand, and this decision is revisited if it fails.
- **`.crswap` files.** Chrome writes through a `.crswap` file and swaps it in on `close()`, and Drive may sync the swap file. The reader ignores anything but `.quotato` files and `attachments/`.
- **A completed write isn't a completed upload.** A sign-out right after a write can beat Drive's upload, and no API reports upload state. The ChromeOS copy says to let Drive finish syncing before signing out.
