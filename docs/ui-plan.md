# Quotato v1: UI plan

Status: draft · Updated 2026-12-09 · Built after the PoC passes M6

- Product scope: [Quotato: Concept & v1](https://claude.ai/artifact/MepzpR2qPuBdYmGfi5ZRiF)
- PoC gates and decisions: [poc-prd.md](poc-prd.md), [poc-plan.md](poc-plan.md), `docs/decisions/`
- Design system: [Quotato design system](https://claude.ai/artifact/2pSWCTaPFewk8jfBCBBsKM) (v2 published with this plan)
- Screens: [Quotato main screens](https://claude.ai/artifact/FcNu2iphw7EYybjqa1TSEB) (Dec 8 boards in the top row, v2 boards under them)

The PoC screens are throwaway (PRD, "Keep vs throwaway"). This plan says what v1's screens are, how a student moves between them, what each shows when it is empty, loading or broken, and in what order to build them once M6 is green. It builds on the Dec 8 design and applies the four changes agreed on 2026-12-09.

## TL;DR

- Seven screens: Start (Quick cite + projects), Project home, Sources, Read, Notes, Bibliography, Print. One sidebar on every project screen; Read collapses it to a 56 px rail under 1440 px.
- Home is "what to do next" and the questions, not a dashboard. No stat tiles, charts or activity feed.
- Read shows real PDF pages in the sandboxed frame. The app draws the selection menu, toolbar and "On this page" rail around it; the reader only draws pages, tints and margin markers. The protocol gains nine changes. Pages go dark in dark mode, except scans.
- Most sources aren't PDFs. Websites and videos get an "Add a quote" sheet: paste the words, pick the question, and add a locator that fits (paragraph, section or time). No model change is needed.
- Highlighters are a light tint plus a 2 px underline in the question's ink: yellow, blue, rose, then green, violet, orange, cyan, plum for questions four to eight, grey for Unsorted. Every ink clears 4.5:1 on white. The first three stay ΔE ≥ 35 apart under all three colour-vision simulations; eight cannot (decision 0024), so the chip's number is the cue and colour the second.
- Two bundled OFL fonts, 145 kB in all: Literata for what a source said, Hanken Grotesk for everything else.
- Build after M6 in ten steps, tokens and shell first, Read in the middle. Core, workers, storage, cite and copy code carry over; the PoC routes and markup don't.

## What carries over from Dec 8, and what changes

Kept:

- Quotes in serif, the student's own words in sans. A student can tell at a glance what they may quote and what they wrote.
- One highlighter colour per research question, shown everywhere the question shows: highlights, chips, sidebar dots, note cards.
- Read keeps the pen (pick a question, then highlight) and the "On this page" rail.
- Quiet chrome: one primary button per view, rings not borders. Since v3 the primary is Quotato's teal, not ink (see [Design system v3](#design-system-v3)).
- Phosphor duotone icons, 16 px in controls.

Changed (agreed 2026-12-09):

1. **No dashboards.** Home drops the 5 stat tiles, the questions table, the sources-over-time chart and the activity feed. It shows what to do next and the questions. Sources drops its 4 tiles.
2. **Softer highlighters.** Saturated yellow, hot pink and mint were the loudest thing on every screen. They become a light tint plus a thin underline in the question's ink, so the reading text leads. See [Highlighter palette](#highlighter-palette).
3. **Read designed for real PDFs.** The Dec 8 mock showed reflowed text on a card. The real reader shows actual PDF pages inside a sandboxed iframe. See [Read](#read).
4. **v1 scope only.** No sources-over-time timeline, no "Search terms for Q3" (the term bank is v1.1), no APA 7 or Chicago 18 tabs: v1 ships MLA 9 and Chicago 17 (D14). The style picker is built to take a third style later.

Also changed, as a consequence:

- Two bundled fonts replace the system stacks. Chromebooks have no SF Pro or New York, so the Dec 8 design fell back to Roboto and a generic serif there. See [Fonts](#fonts).
- The Dec 8 README said "fast + keyboard-first, ⌘K first". PRD D6 overrides it: mouse-first, shortcuts are accelerators. The command palette stays, but every action in it also has a button or menu item.

## Screens and navigation

Routes are SvelteKit paths. Every project screen keeps the project sidebar.

| Screen | Route | Job |
| --- | --- | --- |
| Start | `/` | Paste to cite with no project (Quick cite), plus your projects, "New project" and "Open a backup" |
| Project home | `/p/[id]` | What to do next, and the questions |
| Sources | `/p/[id]/sources` | Every source; add, edit, attach a file, fix a check |
| Read | `/p/[id]/read/[source]` | Read an attached PDF and highlight quotes into notes |
| Notes | `/p/[id]/notes` | File notes from Unsorted under questions; add your thinking; copy a note with its citation |
| Bibliography | `/p/[id]/bibliography` | The finished works cited / bibliography, the full check, export |
| Print | `/p/[id]/print` | Printable notes and bibliography for a teacher (Concept U11) |

Not screens:

- **Add source** is a sheet over Sources (paste box, "Fill in by hand", "Import a file" for RIS / BibTeX).
- **Source details** open in a side panel on Sources, so the list stays in view.
- **Project settings** is a sheet from the project menu: name, style, NHD category, questions, back up, restore.
- **Search** (the command palette) is an overlay from the sidebar's search field. It finds sources and notes and lists commands; each command also lives on a button or menu.

### The sidebar

232 px, on the `bg` ground, from the top:

1. Project menu: the project name and a chevron. It opens a menu with every project, "New project", "Open a backup", "Project settings".
2. Search field ("Search or cite…"). A click opens the palette; pasting a DOI into it starts Quick cite in this project.
3. Home, Sources (count), Notes (count), Bibliography.
4. Questions: one row per question with its colour swatch, its short label and its note count, then "Unsorted" with its count. A click opens Notes filtered to that question. "Add a question" sits at the end.
5. Footer: the save badge (see [Backup badge](#backup-badge)).

Read is not a sidebar item: a student opens a file from its source (the "Read" button on a source row, or a note's page link). While reading, the open file shows as an indented row under Sources.

On screens under 1440 px wide (most Chromebooks are 1366 × 768) the sidebar collapses to a 56 px icon rail on Read, with a button to pin it open. Every rail icon has a tooltip and an accessible name.

### Getting around without the keyboard

D6: everything is reachable by click, drag or menu. Shortcuts are listed in menus beside the action they speed up, never only in a help page.

| Action | Mouse | Accelerator |
| --- | --- | --- |
| Search, jump to a source or note | Sidebar search field | Ctrl K |
| Add a source | "Add source" button on Sources | Paste anywhere in a project with nothing focused |
| Highlight under a question | Pick the pen, then select text | 1, 2, 3 pick the pen while reading |
| File a note | Drag the card onto a question, or its "Move to…" menu | 1, 2, 3 on a focused card |
| Copy a note with its citation | "Copy" on the card | Ctrl C on a focused card |

## First run

Goal (Concept): paste → citation → copy in under 60 seconds, with no project setup. Then offer "Save as a project?".

1. A first visit to `/` shows Start with the paste field focused and empty. Its placeholder: "Paste a DOI, ISBN or link". Under it, the style switch (MLA 9 · Chicago 17). Under that, two quiet buttons: "New project" and "Open a backup" (R15: always there, so a wiped browser has a way back).
2. Paste. The citation card appears at once with the identifier and "Looking it up…" (R1: the source exists as `pending` before the lookup returns). PoC M1 measured paste → citation at 14 to 39 ms median with recorded responses; live lookups take longer, so the card never waits on the network to appear.
3. The lookup fills the card. "Copy citation" is the one primary button. "Copy in-text" sits beside it (MLA), or "Copy note" with Full / Short (Chicago, Full the first time, R3). A copy changes the button to "Copied" with a check for 1.5 s.
4. Checks stay quiet while capturing (Concept). Quick cite shows only findings for this one source, at most two, under the card (R10).
5. A failed lookup turns the card into "We couldn't find that one" with "Fill in by hand", prefilled with the identifier (R1).
6. On the second citation a line appears above the list: "Keep these together? Save as a project". It's a banner, not a dialog, and "Not now" hides it until the fifth source.
7. "Save as a project" opens a small sheet: project name (empty, placeholder "e.g. Iodized salt, 1924"), style (prefilled from Quick cite), and "Add research questions now" (optional, collapsed). "Save" moves the Quick cite sources into the new project (D11) and opens its Home.

A returning student with projects lands on Start too. Projects are listed under the paste field, most recent first. There's no auto-open of the last project: a student who wants one citation shouldn't have to leave a project to get it.

The 60-second goal gets an e2e test: a timed Playwright run from an empty context through paste → copy, with recorded responses, failing past 10 s of app time (the rest of the minute is the student).

## Screen by screen

Each screen lists its job, what it shows, and its empty, loading and error states. Copy follows the design system's voice: sentence case, no exclamation marks, the fix named.

### Start

- **Shows:** paste field, style switch, the Quick cite results for this browser (newest first, each with Copy), then "Your projects" with name, source count and last opened, then "New project" and "Open a backup".
- **Empty:** a first visit shows only the paste field, the style switch and the two quiet buttons.
- **Loading:** a pending citation card with the identifier and "Looking it up…". Projects list from IndexedDB in one frame; no skeleton.
- **Errors:** lookup failed → "We couldn't find that one" + "Fill in by hand". Offline → the card says "You're offline. We'll fill this in when you're back." and stays pending (R1). Not a DOI or ISBN → "That doesn't look like a DOI or ISBN. Fill it in by hand?" Storage full → a banner with "Back up and free space" (the PoC shows `QuotaExceededError` as a message; v1 gives it a next step).

### Project home

- **Shows:**
  - The project name and its line (e.g. "National History Day 2027 · Historical paper"), and the working thesis if the student wrote one, with "Edit".
  - **Next up:** at most three items, each one sentence with one button, picked in this order: Unsorted notes to file ("7 notes aren't under a question yet" → "File notes"), checks to fix before export ("2 citations need a fix" → "Check bibliography"), a file with no notes yet ("You attached Hale 2019 but haven't read it" → "Read"), backup due ("Not backed up since Dec 2" → "Back up now"). Nothing to do → "You're caught up. Add a source or keep reading."
  - **Questions:** one card per question with its chip, its words, its note count and how many of those notes come from primary sources, with "Open notes". "Add a question" at the end.
- **Empty (new project, board "Home, new project · v2"):**
  - Next up starts with "Write the questions your paper answers": three inline fields with example placeholders, "Save questions" and "Skip for now". Writing questions is the hardest NHD step, so it comes first.
  - Then "Your 2 sources have no file yet" ("Open sources").
  - Then "This project is only in this browser" ("Back up now").
  - With no sources at all, the second item is "Add your first source" with the paste box inline.
- **Loading:** the project opens from IndexedDB; the shell shows at once and the cards fill in one frame.
- **Errors:**
  - Open in another tab: a banner "This project is open in another tab. Use it here?" with "Use it here" (R9). The screen stays readable underneath.
  - Couldn't open: "This project couldn't be opened from this browser's storage." with "Open a backup".

### Sources

- **Shows:** title, a count line ("6 sources · 3 primary · 23 notes"), "Add source" (primary). A filter row: All · Primary · Secondary, and the question chips. Then the list: kind icon, title, author · kind · year, the questions it answers (chips), its note count, and one status in words with an icon ("Needs a page", "Looking it up…", "No notes yet"). A click opens the side panel: the citation as it will print, the fields with their provenance (looked up / imported / typed), files with "Read", the notes from it, and its findings. A source with no PDF (a website or video) has "Add a quote" where a PDF source has "Read"; see [Sources that aren't PDFs](#sources-that-arent-pdfs). The status replaces the note count when there is one, so titles get the room and wrap to two lines instead of truncating.
- **Empty:** "No sources yet. Paste a DOI, ISBN or link to add your first." with the paste box inline and "Fill in by hand".
- **Loading:** pending lookups show "Looking it up…" on their row; the rest of the list is there.
- **Errors:**
  - Lookup failed on a row: "We couldn't find this one" + "Fill in by hand", prefilled.
  - Duplicate paste: the existing source opens and flashes once ("You already have this one", R5).
  - Attach fails for storage: "There isn't room for this file in this browser." + "Back up and free space".

### Read

See [Read](#read) below.

### Notes

- **Shows:** a board with Unsorted first, then one column per question, each with its chip, its words and its count. A card shows the quote in serif with its highlight tint, the short cite and page, then the student's thinking in sans. "By question" / "By source" switches the grouping. Cards drag between columns. Every card, filed or not, has a "Move to…" menu (the ⋯ button) that does the same with a click, because trackpad drag is hard on a Chromebook. A column shows its first cards, then "6 more". "New note" (primary) makes a typed note with an optional page.
- **Empty:** Unsorted: "Highlights you make while reading land here." with "Open a source to read". A question column: "Drag notes here, or use Move to on a note."
- **Loading:** none beyond the project open.
- **Errors:**
  - A quote no longer matches its page (the live text hash changed): the card says "This file reads differently now. The quote is kept as you saved it." No red, no blocking.
  - Read-only tab: drag and edit are off, with the R9 banner.

### Bibliography

- **Shows:** style switch (MLA 9 · Chicago 17), "Copy works cited" (primary; "Copy bibliography" for Chicago), "Export" (menu: Word-ready HTML, PDF via print, CSL-JSON, RIS later). The entries as they'll print, with hanging indent, in the bundled sans (serif is kept for words a source said). The question chips beside each entry, marked "not copied". A check panel on the right: the count left to fix, then each finding grouped by source with its fix button. Options: "Annotated (NHD)" and "Split primary and secondary". Both are on by default for NHD projects, which titles the list "Annotated Bibliography". An entry with no annotation shows "Add an annotation", which isn't copied, and the check panel counts it. A flagged entry carries the same info icon as its check.
- **Empty:** "Your bibliography fills in as you add sources." with "Add source".
- **Loading:** `cite.worker` renders on load; entries appear together. A Chicago engine build takes about 20 ms (decision 0001), so no skeleton.
- **Errors:**
  - A source that can't render (missing title, say) shows its finding in place of the entry: "Add a title to show this source."
  - Clipboard refused: "Your browser blocked copying. Select the text and copy it yourself." with the entries selected.

### Print (teacher handoff)

- **Shows:** a print-styled page: project name, questions, notes grouped by question (quote in serif with its page, thinking in sans), then the bibliography. A "Print or save as PDF" button; nothing else on screen.
- **Empty:** same states as Notes and Bibliography, in print wording.

### Backup badge

Lives in the sidebar footer and on Start beside each project. Three states (R14), each an icon plus words, never colour alone:

| State | Words | When |
| --- | --- | --- |
| Device only | "Only on this device" | After first save, until a verified backup |
| Backed up | "Backed up · Dec 9" | A verified download of the current snapshot started; back to Device only after 50 edits or 24 h |
| At risk | "This browser may delete it" | `persisted()` false, or a quota error |

A click opens a popover: what the state means in one sentence, "Back up now" (primary), and "Open a backup". While a backup builds: "Checking your backup…" (the export worker runs the real importer first, R12); a failed check says "This backup didn't pass its check. Nothing was downloaded." with "Try again".

## Read

Job: read an attached PDF and turn passages into notes under a question, with the page right.

Boards: "Read · v2" (the working screen) and "Read states · v2" (loading, scan, password, damaged, capture off, lost highlight).

### Layout

From left to right at 1366 × 768:

1. **Rail** (56 px): the sidebar collapsed, with a pin button. Wide screens keep the full sidebar.
2. **Toolbar** (56 px tall, over the well):
   - back to the source
   - title and "author · year"
   - the page field `p. [47] · PDF 52 of 312`, with up and down buttons
   - zoom (− 110% +)
   - "Highlight into" with the pens: Ask, Q1, Q2, Q3
3. **Well:** the sandboxed reader frame on `surface-sunken`. Pages follow the theme (see [Dark pages](#dark-pages)).
4. **"On this page"** (320 px panel):
   - prev and next page
   - count chips for the page
   - the page-confirm card, when it's due
   - one card per highlight on this page, in page order
   - footer: "10 more highlights in this file · Show all"

The page field takes either number. Typing "47" goes to printed page 47. "pdf 52" or a number past the last printed label goes to the physical page.

### Who draws what

The reader frame stays dumb. It has no app CSS, no app state, and only the protocol.

| Drawn by the reader (inside the frame) | Drawn by the app (outside the frame) |
| --- | --- |
| Page canvas and text layer | Toolbar, pens, page field, zoom |
| Highlight tints, 2 px underline in the question ink, 3 px when active | The selection menu, positioned from the rect the reader posts |
| Margin markers (the 18 px square with 1, 2, 3 or a dot) | The "On this page" panel and its cards |
| The page placeholder while a page renders | Every message, banner and error with words |

The reader can't read the app's CSS variables, so `reader.css` carries both highlight families (light and dark) as literal values: the tints, inks and `unsorted`. The app sends tone names and the page mode, never colours.

### Protocol additions

These go in `packages/core/src/reader/protocol.ts`. Every addition keeps the existing rule: shape and range checks in the guard, and a selection still has to match stored page text.

| Direction | Message | Why |
| --- | --- | --- |
| to reader | `draw.highlights[].tone` (`q1` `q2` `q3` `unsorted`) and `active` | Tint and underline per question, and the ring on the one being edited |
| to reader | `goto{page, id?}` | The page field, prev and next, and a click on a rail card. With `id`, scroll it into view and flash it once |
| to reader | `zoom{scale}` | The zoom control lives outside the frame |
| to reader | `focus{}` | Give the frame focus after a menu closes, so arrow keys scroll |
| from reader | `selection` gains `rect{x,y,w,h}` and `point{x,y}` | The app places the menu without reaching into the frame |
| from reader | `selection-clear{}` | Close the menu on collapse, scroll or a new mousedown |
| from reader | `view{page}` | Keep the page field and the panel in step while scrolling |
| from reader | `hl-click{id}` | A click on a highlight opens its card in the panel |
| from reader | `key{key}` for an allowlist only: `1` `2` `3` `Escape` | The frame has focus while reading, so the pen keys have to be forwarded. Nothing else is |

Selections stay clamped to one page. A drag past the end of a page stops there, and the app shows a 2 s note: "Stopped at the end of p. 47". `MAX_QUOTE` (5000) shows as "That's a long quote. Highlight a shorter part."

### Capture

**The pens.** The default pen is **Ask**: select text and the menu appears. With a question pen (Q1, Q2 or Q3), mouse-up saves straight into that question, with no menu. Its card appears in the panel with "Saved to Q2" and an Undo for 6 s. Keys 1, 2 and 3 pick a pen, and Esc goes back to Ask.

**The selection menu.** It holds `Unsorted | Q1 Q2 Q3 | Copy`, and each chip has the question's tint, ink text and tooltip.

- It opens above the selection, centred on the mouse-up point, and flips below only when there's no room above. It never covers the selected text.
- It closes on Esc, a click outside, scroll, or a new selection.
- It doesn't open for a double-clicked single word, which is often a lookup rather than a quote. Drag a little further and it does.
- It fades in over 120 ms with no movement.

**A saved highlight.** The quote becomes a note with its tone, page and canonical text (R6). The panel card shows:

- the chip
- the quote in serif
- an optional "Add your thinking" field
- a menu with "Move to question", "Copy with citation" and "Delete"

A click on a card scrolls the page to it (`goto`), and a click on a highlight selects its card (`hl-click`).

**Page confirm.** The first capture in a file asks once, in the panel: "Is this page 47 in print?" with "Yes, p. 47" and "Change". The suggestion comes from PDF.js `getPageLabels()` when the file has labels, or offset 0 when it doesn't. The answer is stored as `pageOffset` on the file (printed = physical + offset). Until it's confirmed, the notes from that file carry "Page not confirmed", in Sources and in the bibliography check.

### States

Every state keeps the same frame: toolbar, well and panel. The words say what happened and what still works.

| State | What the student sees |
| --- | --- |
| Page rendering | Flat paper at the page's size with "p. 48", and a spinner only after 400 ms. No shimmer |
| Scanned page (no text layer) | A bar: "This page is a picture, so text can't be selected" + "Type a note". The pen is off for that page only |
| Password | "This PDF is locked" with a password field, inside the frame; held for the session only. A wrong password: "That password didn't open it." |
| Damaged file | "This file won't open. It may be damaged or not really a PDF. Your notes from it are safe." + "Replace file" |
| Page failed to render | In place of that page: "This page didn't draw." + "Try again". Other pages are unaffected |
| Capture off: file changed | "Highlighting is off: this is a different copy of the PDF." + "Why?" Reading works |
| Capture off: fonts | "Highlighting is off: this PDF's fonts didn't load, so its text can't be matched." |
| Capture off: read-only | "This project is open in another tab." + "Use it here" (R9) |
| Lost highlight | "2 highlights couldn't be placed" at the top of the panel, each with its quote, "Find it again" and "Keep as a note" |

### Dark pages

A white page in a dark app is the brightest thing on screen, and Read is where students stare longest, so pages follow the theme.

- In dark theme the reader draws text pages inverted: `filter: invert(0.89) hue-rotate(180deg)` on the canvas gives `paper` `#1b1d21` with `paper-ink` `#d6d8dc` (11.8:1). Highlights are drawn above the canvas, uninverted, in the dark tints with `mix-blend-mode: screen`.
- Scans and image-only pages would turn into photo negatives, and many NHD primary sources are scans: newspapers, archive cards. A page with no text layer, or one that is mostly image (more than 60% of its area, from the PDF.js operator list), stays white and uses the light highlight family (`.q-paper--white`). A file can mix both kinds.
- The reader's view menu has "Page colours: Match theme / Always white", saved per device.
- The `init` message gains `theme` (`light` `dark` `contrast`) and a `page-colours` setting, and `draw` is re-sent when either changes.

### Performance to measure before building

The PoC draws `.hl` boxes with `mix-blend-mode: multiply`. Test this on a Chromebook-class machine (4× CPU throttle at minimum, a real Chromebook if one is around): 200 highlights over 30 pages, scrolled at full speed. Measure it in both themes: dark pages add a canvas filter and use `screen` instead of `multiply`. If scrolling drops below 50 fps, drop the blend for a tint drawn under the text layer at 45% opacity, keeping the underline at full strength. If the filter alone costs frames, invert once into an offscreen canvas per page render instead.

Measured 2026-12-11 (`e2e/scroll.test.ts`, headless Chromium with software compositing at 4× throttling on a MacBook, not a real Chromebook): the five drawings interleaved over 6 rounds, mean fps with a 95% interval. No highlights 51.6 ± 5.7; light with `multiply` 46.8 ± 7.5; light, 45% tint, no blend 49.5 ± 6.2; dark with the filter and `screen` 42.8 ± 8.6 (two rounds at 32 and 34); dark with the filter and no blend 48.3 ± 6.7. The noise between rounds is as large as the differences, so none is significant, but both blends average under 50 and no blend stays within 3 fps of no highlights. So both themes drop the blend for the 45% tint with the underline at full strength. The filter costs about 1 fps (dark versus light without a blend), so it stays a CSS filter.

Built 2026-12-11, with these changes from the plan above:
- The canvas renders with a transparent background over the page's paper, so a tint sits under the ink at full strength. Only a mostly-picture page gets the 45% tint over its canvas.
- A mostly-picture page is found from its rendered pixels (more than 60% opaque in a 48×64 copy), not the operator list. That's one cheap read after each render, and it catches a scan that also has a text layer.
- The theme reaches the frame as its own `look` message, sent at start and whenever the theme or the page-colours setting changes, instead of riding on `init`.
- A card shows the note's thinking but can't edit it yet; that waits for the shared text editor in V5.
- The password card is the app's, over the well, in the same style as the other states; the password goes to the frame over the port and stays in memory for the tab. The file's bytes are still only opened in the frame.
- Capture off for read-only has no bar of its own: the layout's "open in another tab" banner with "Use it here" is already on every project screen.
- "Find it again" moves the lost note to the next passage the student selects (mouse up, or Enter for a keyboard selection); its quote stays as saved. "Keep as a note" keeps the quote and page and drops its place in the file.
- A typed note from a scanned page is tied to the file and page but to no place on it, so it shows in Notes, not as a card beside the page.


## Sources that aren't PDFs

Most student sources are web pages, and some are videos. v1 can't show either inside Quotato. Most sites refuse to be framed, fetching them hits CORS, and embedding a video player would send data to the video host, which breaks "only the lookup goes online". So quotes from these sources are pasted in. Board: "Add a quote · v2".

- **Add a quote** is a sheet from the source's row, its side panel, or "New note". It has these fields:
  - The words, in serif, kept as pasted.
  - A locator that fits the kind of source:
    - website: "Nothing · Paragraph · Section"
    - video: a start time and an optional end time
    - book or article with no file: "Page"
  - The question it answers, as four toggle buttons (Unsorted, Q1, Q2, Q3).
  - "Your thinking", optional.
  - A live preview of the in-text citation.
- **No model change.** `CslLocatorLabel` already has `paragraph`, `section` and `timestamp`, and R8 already allows hand-typed notes with an optional locator. The sheet is the v1 form of R8.
- **Checks follow the source kind.** Q002 ("quote with no locator") fires only for sources that have pages. A website quote with no locator is correct MLA, and flagging it would teach students to make up page numbers.
- **The way into the reader stays open.** If a student saves a web page as a PDF (Chrome's Print → Save as PDF works on a Chromebook) and attaches it, the source gets "Read" and capture works as for any PDF. The citation stays the website's, not the PDF's.
- **Video times** are typed `12:34` and stored and cited as MLA wants them (`00:12:34–00:12:41`). The sheet says "Videos aren't played inside Quotato", so nobody hunts for a player.
- **Not in v1:** a browser extension or bookmarklet that sends a selection from any page with its URL. It would remove the copy-paste step, but it adds a second codebase and a permission prompt. It's a v1.1 candidate, judged by how often students use "Add a quote" on websites.

## Highlighter palette

Board: the design system's colour section; every value is in its `tokens.json`. Contrast is WCAG 2.x. The colour-vision numbers are CIE ΔE between the three inks after a Machado 2009 simulation at full severity.

| | Light tint | Light ink | Dark tint | Dark ink | Contrast-theme ink |
| --- | --- | --- | --- | --- | --- |
| Q1 | `#fce9a8` | `#8d6000` | `#4a3c12` | `#f0c75e` | `#7a5200` |
| Q2 | `#cfe6f7` | `#1f6fb2` | `#173549` | `#7fbdf0` | `#174f80` |
| Q3 | `#f7d6dc` | `#b3365b` | `#4d1f2b` | `#f29bb1` | `#8c2444` |
| Unsorted | `#e3e9e9` | `#5d696a` | `#252c2d` | `#a1acac` | `#455052` |

Light-theme numbers:

| Check | Q1 | Q2 | Q3 | Bar |
| --- | --- | --- | --- | --- |
| Ink on `surface` (white) | 5.52 | 5.28 | 5.84 | 4.5 (text) |
| Ink on `bg` | 4.79 | 4.58 | 5.07 | 4.5 |
| Ink underline on its own tint | 4.56 | 4.10 | 4.34 | 3.0 (non-text) |
| `on-highlight` text on tint | 15.1 | 14.2 | 13.6 | 4.5 |
| Tint on white | 1.21 | 1.29 | 1.35 | none: paint, never the only cue |

- Dark theme: every ink is ≥ 8.5:1 on `surface`, and text on the tints is ≥ 9.8:1. Contrast theme: every ink is ≥ 6:1.
- Colour vision: the inks are ΔE ≥ 38 apart under deuteranopia, ≥ 37 under protanopia and ≥ 35 under tritanopia. Dec 8's Q2 and Q3 inks were ΔE 23 apart under deuteranopia. That is why yellow / pink / mint became yellow / blue / rose, and why blue left the check colour.
- Colour never works alone. Chips say Q1, Q2 or Q3, the pen says "Q2", and the rail cards name the question.
- `selection` is darker than `unsorted` (`#bcc7c7` vs `#e3e9e9` light; `#3a4546` dark), so a live selection never looks like a saved highlight.
- Checks are neutral: `finding` `#364244` on `finding-bg` `#edf2f2` (9.2:1). Focus and the primary action are Quotato's teal (`#00766d`), a hue no question uses. Blue means Q2 and nothing else.
- Forced colours (Windows high contrast; ChromeOS has none): highlights draw as `Mark` with a `CanvasText` underline, and chips keep their labels.


## Fonts

Both are SIL Open Font License 1.1 with no Reserved Font Name, so subsetting and pinning axes need no renaming. Sources: `google/fonts` `ofl/literata` and `ofl/hankengrotesk`. Subset to Latin + Latin Extended with fonttools; sizes measured with `wc -c`.

| Face | Role | Build | woff2 bytes |
| --- | --- | --- | --- |
| Literata Regular | `serif`: anything a source said | static 400, opsz pinned at 16 | 47,136 |
| Literata Italic | italics inside quotes | static 400, opsz 16 | 47,904 |
| Hanken Grotesk | `sans`: UI, the student's words, the bibliography | variable, wght 400–700 | 30,960 |
| Hanken Grotesk Italic | titles of works in citations | static 400 | 18,956 |
| **Total** | | | **144,956** |

- **Why these:**
  - Literata was drawn for long reading on screens, has optical sizes, and keeps its shapes at ChromeOS's slight autohinting.
  - Hanken is a plain grotesk with a real italic, and MLA italicises titles.
  - Their x-heights (0.507 and 0.493 em) sit on the same pixel from 14 to 18 px, so a quote next to a note doesn't look like two sizes.
  - Both cover every Vietnamese and Polish letter, so a source author's name doesn't fall back mid-word.
- **Shortlist** (all measured, in the research file): Source Serif 4, Newsreader, Gelasio, Crimson Pro; Public Sans, Geist, Figtree, Atkinson Hyperlegible Next.
  - Figtree, Atkinson and Instrument Sans lack Vietnamese.
  - Source Sans 3, Lora, IBM Plex Sans and Charis carry a Reserved Font Name, so a subset would need renaming.
- **Loading:**
  - Self-hosted from the app origin, precached by the service worker so they work offline.
  - `<link rel="preload">` for the two upright files.
  - `font-display: swap`, with `size-adjust` and ascent overrides on local Arimo and Tinos fallbacks so the swap doesn't shift lines.
- **Stacks:** `"Hanken Grotesk", system-ui, sans-serif` and `Literata, Georgia, serif`. No mono.
- **Ramp:** 14 styles, and nothing else. CSS sets type with `font: var(--text-<name>)`, never with sizes. Body is never under 14 and nothing is under 12.

| Style | Size | Weight | Used for |
| --- | --- | --- | --- |
| `display` | 28/34 | 600 | The project name on Home |
| `large-title` | 24/30 | 600 | Screen titles |
| `title` | 20/26 | 600 | Panel titles (the selected source) |
| `heading` | 16/22 | 600 | Section heads inside a screen: Next up, Questions |
| `headline` | 14/20 | 600 | Column, panel and group titles |
| `body-medium` | 14/20 | 500 | Row titles, buttons, sidebar items |
| `body` | 14/20 | 400 | Default text and fields |
| `note` | 15/22 | 400 | The student's thinking, large inputs |
| `label` | 13/18 | 500 | Small buttons, segmented controls, the selection menu |
| `small` | 13/18 | 400 | Secondary sentences, tips, the details table |
| `caption` | 12/16 | 400 | Metadata and hints |
| `locator` | 12/16 | 500 | Page numbers and counts |
| `quote` | 16/26 serif | 400 | A source's words |
| `quote-compact` | 14/22 serif | 400 | Quotes on cards and in lists |

- **Hierarchy:** each step down a screen drops size or weight, never both at once and never back up. Since v3 the screen title lives in the top bar: top bar title (14/600) → section head (14/600; on Home, Next up is `title` 20/26 and the other heads `heading` 16/22, so the screen has a lead) → row title (13/500) → metadata (12). Row titles are never larger than the section head above them. Chrome (sidebar items, rows, buttons, menus) is 13 px; what a student reads or writes (quotes, notes, fields) keeps 14 to 16.

## Design system changes

Design system v2 is published over the Dec 8 version (same artifact); the canvas keeps the Dec 8 boards and adds the v2 boards under them.

**Tokens:**

| Change | Tokens |
| --- | --- |
| New | `paper`, `paper-ink`, `unsorted`, `unsorted-ink`, `selection`, sizes `rail-w` 56 and `panel-w` 320, type `note` 15/22, `heading` 16/22, `label` and `small` 13/18. Generated at the top of `bundle.css` from `tokens.json`: `--text-*` and `--tracking-*` for every type style, and the motion tokens `--ease-out`, `--ease-hover`, `--dur-press`, `--dur-hover`, `--dur-menu`, `--dur-sheet` |
| Changed | `q1`–`q3` and their inks (softer tints, colour-vision-safe inks), `highlight` (now = `unsorted`), `finding` and `finding-bg` (neutral), `focus` (ink), `verified` (`#0f7a3a`, 5.43:1), `display` 28/34, font families, `ring` (light) gains a 1 px lift under the hairline |
| Removed | `highlight-mark`, `mono`, the `stat` type style |

**Components:**

| Change | Component |
| --- | --- |
| Rewritten | `ReaderPage`: a real PDF page (`.q-paper`) with margin markers, themed, `.q-paper--white` for scans. `QuestionChip`: tint + ink text; dots are tint squares with an ink ring. `Finding`: neutral, no mono id |
| New | `SelectionMenu` (`.q-selmenu`), `NextUp` (`.q-next`), icon button (`.q-btn--icon`), large field (`.q-field--lg`) |
| Adjusted | `Button` press 0.97 and `--flush` (a ghost button that starts a line pulls back so its icon lines up with the text above). Segmented control 32 px tall, the same as buttons and fields. One focus ring for every control, including ones built with `all: unset`. `plus`, `minus`, `x` and `dots-three` drop their duotone layer, which is a square and read as a checkbox. `SourceRow` status replaces the note count when there is one. `NoteCard` thinking at 15/22 |
| Removed | `.q-stat`, `.q-panel__link`, the hub panels |

The app takes `bundle.css` and the generated `tokens.css` as plain CSS. The PoC uses no Tailwind, and v1 doesn't add it.

### Design system v3

After V0 the owner found the shell "pretty ugly": all grey, a black button, small flat text, a big title on every page. v3 (2026-12-10) changes the direction before V1 builds on it. Picked: colour as meaning, light by default, a thin top bar, dense chrome.

- **Colour.** Neutrals carry a cool slate-teal cast instead of flat grey. `primary` and `focus` become Quotato's teal (`#00766d` light, 5.5:1 with white text; `#5cc6bb` dark), a hue none of the three question colours uses. Teal marks the primary action, the current page's icon, the project mark and empty-state marks; question colours stay the only colour on content. The question tints and inks are unchanged, so the colour-vision numbers above still hold.
- **Shell.** The sidebar sits on `bg`; the screen is one white content panel (`.q-content`) inset 8 px, with a ring. The current sidebar item is lifted onto `surface` with a ring. A project shows as a teal mark with its first letter (`.q-mark`) in the project menu and on Start.
- **Top bar.** Each screen's big title is gone. A 44 px bar (`.q-topbar`, `bar-h`) at the top of the panel shows "project / screen", with the screen's own actions on its right. Home shows the project name alone.
- **Density.** Sidebar items 28 px at 13 px; rows, buttons and menu items at 13 px. Lists sit flat on the panel (`.q-list` has no card) and hover with the new `row-hover`, lighter than `control-hover`.
- **New:** tokens `row-hover`, `bar-h`; components `.q-content`, `.q-topbar`, `.q-mark`, `.q-empty` (an icon tile, one sentence), `.q-backup` (the backup badge with its state icon). `display` and `large-title` are left for Print.
- The published design-system artifact is still v2; `tokens.json` here is the source until it is republished.

## Motion

Motion confirms what happened, nothing more. Every animation is 250 ms or less and moves only `transform` and `opacity`. Durations and curves are tokens; CSS never types a raw `ms` or curve, and never `transition: all`.

| What | Motion |
| --- | --- |
| Hover | Buttons: background and colour over `--dur-hover` (120 ms), `--ease-hover`. List rows, sidebar items and menu items change instantly, so a pointer sweeping a list leaves no trail. Hover never moves anything |
| Press | `scale(0.97)` over `--dur-press` (120 ms), `--ease-out`. Disabled buttons don't move |
| Menus and popovers | `--dur-menu` (180 ms), `--ease-out` = `cubic-bezier(0.23, 1, 0.32, 1)`. Opacity plus scale from 0.97, growing from the trigger (`transform-origin` at the trigger's edge), never from `scale(0)`. Exit in 120 ms. Opened by a key: no animation |
| Sheets (Add source, Add a quote) | `--dur-sheet` (200 ms), opacity plus scale from 0.98, growing from the control that opened it (`--from-x`/`--from-y`; centred when nothing had focus). Exit in 140 ms |
| Selection menu | Opacity only, 120 ms, no movement: it sits on the text being read |
| A highlight is saved | Its rail card's ring is a pseudo-element that fades out over 240 ms. It is a transition, not keyframes, so a quick second save picks up from where the first left off. The "Saved" badge stays 2 s |
| Note dragged to a question | Pick up: the card takes the `popover` shadow and scales to 1.02 in 120 ms, then follows the pointer 1:1. Drop: it settles into the slot in 200 ms (`--ease-out`), and the cards around it move with transforms (FLIP), never by animating height. Filed by menu or key: no animation |
| Copy | The button's label changes to "Copied" with a check for 1.5 s; no motion |
| Loading | No shimmer. A spinner appears only after 400 ms |

- No animation on keyboard actions or anything done many times an hour: pen keys, Ctrl K, page up and down.
- `prefers-reduced-motion`: keep the fades, drop the movement. Press scale, scale-ins and FLIP moves become opacity-only or instant; a dragged card still follows the pointer, since that is direct manipulation, but settles instantly. The save flash becomes the static "Saved" badge.
- Scrolling in the reader is the browser's own. Nothing hijacks it.

## Keeping it consistent

The v2 boards drifted from the design system within a day: 33 different `font:` shorthands, radii of 1, 2, 4, 6 and 8 px, and paddings of 10, 14 and 18 px. Each looked fine alone. Together they are why the screens felt slightly off. Review won't catch this; a check will.

- **Everything is a token.** Colour, type (`--text-*`), letter-spacing (`--tracking-*`), radius, shadow, duration and easing are `var()` only. Spacing is on the 4 px grid, with 1, 2 and 6 px allowed for hairlines and tight insets. A weight of 400, 500 or 600 may stand alone, for a bold run inside a token style.
- **A lint gate in CI.** stylelint over `.css` and `.svelte` files (`postcss-html` reads the `<style>` blocks), using only built-in rules, so no plugin:
  - `declaration-property-value-allowed-list`: colour properties, `font`, `letter-spacing`, `border-radius`, `box-shadow` and the transition and animation timing properties accept `var(...)` only. Also allowed bare: `0`, `none`, `inherit`, `currentColor`, `transparent`, `50%`. `padding`, `margin` and `gap` accept a regex that is the 4 px grid plus 1, 2 and 6 px.
  - `declaration-property-value-disallowed-list`: `transition` with `all`; `font-size` and `line-height` with any value.
  - `color-no-hex` and `color-named: never`.
  - It fails the build; it doesn't warn.
- **One escape hatch, with a reason.** `/* raw: <why> */` on a declaration or at the start of a rule. Today's real ones are all print samples: the PDF page's own text and running head, a yellowed scan sample, and the cover wordmark. Anything else gets a token or doesn't ship.
- **The same check ran on these boards.** `tokenlint.py`, a 50-line version of the rule set above, went from 180 problems to 0 on the v2 boards, `bundle.css` and every design system preview. The design system's own previews are linted too, so the reference can't drift from the rule.
- **Screens are composed from components.** A screen's own CSS is layout only: grid, gap and width. Anything with a background, a radius or a shadow is a component in `bundle.css`. A board that needs a new look adds a component, not a one-off rule.

## Build order after M6

Starts after M6 is green. Each step ends with its e2e test passing in Chromium, WebKit and Firefox, and a screenshot pass against its v2 board.

1. **Tokens and fonts.**
   - Generate `tokens.css` from the design system's `tokens.json` with a small script in `apps/web`, checked in, and add the four woff2 files.
   - Write `bundle.css` as the base component layer, with the generated token block at its top.
   - Add the stylelint gate from [Keeping it consistent](#keeping-it-consistent) and make it fail CI before any screen is built.
   - Add a contrast test that reads `tokens.json` and asserts every pair listed in [Highlighter palette](#highlighter-palette), so a token edit can't quietly break it.
2. **Base components** as Svelte 5 components over the `q-` classes: Button, Seg, Field, Chip, Dot, Badge, Finding, Card, Menu, Popover, Sheet, Tooltip. Menus and sheets get focus trapping and Esc here, once.
3. **Shell and routes:** Start, the project layout with sidebar and rail, the route table, and the R9 read-only banner.
4. **Quick cite and first run** on Start, with the timed first-run e2e (paste → copy, ≤ 10 s of app time).
5. **Sources:** the list, side panel, Add source sheet, attach a file, and "Add a quote" for non-PDF sources. Q002 in `packages/core/src/checks/rules.ts` learns the source kind, since today it fires on any quote with no locator (see [Sources that aren't PDFs](#sources-that-arent-pdfs)); rerun the H5 holdout after.
6. **Read:** do the [performance measurement](#performance-to-measure-before-building) first, then:
   - the protocol additions in `packages/core/src/reader/protocol.ts` and the guard
   - draw tones, markers and dark pages in `apps/reader`
   - the toolbar, pens, selection menu and "On this page" panel
   - page confirm and every state on the "Read states" board
7. **Notes:** the board by question and by source, drag to file plus the "Move to" menu, typed notes, and copy with citation.
8. **Bibliography:** style switch, NHD annotated and split options, the check panel, copy, and export.
9. **Home:** Next up (it reads what steps 5 to 8 produce), questions, and the empty project.
10. **Backup badge, Print, and the theme pass:** dark, contrast, forced colours, reduced motion, and a check on a real Chromebook at 1366 × 768.

**Kept from the PoC** (moved, not rewritten):

| Kept | Notes |
| --- | --- |
| `packages/core`: `model/*`, `cite/*`, `sources/*`, `checks/*`, `file/*`, `reader/canonical.ts`, `reader/protocol.ts`, `errors.ts` | The product logic and its tests. The protocol is extended, not replaced |
| `apps/reader` | Same sandbox and guard. `reader.css` gains the tones, markers and dark pages |
| `apps/web/src/lib/workers/*` (`cite.worker`, `lookup.worker`, `backup.worker`, `rpc`) | Unchanged |
| `apps/web/src/lib/storage/*`, `projects.ts` | Unchanged; the R9 lock becomes the read-only banner |
| `cite.ts`, `copy.ts`, `purify.ts`, `reader.ts`, `backup.ts`, `strings.ts`, `SafeCitationHtml.svelte`, `quickcite.svelte.ts` | Logic kept. `strings.ts` takes the new copy |

**Thrown away:** `routes/*` (`+page.svelte`, `cite`, `read`), `Sources.svelte`, `SourceForm.svelte`, `Findings.svelte`, `SaveStatus.svelte` and `BackupBadge.svelte` markup. The form's validation logic moves into the new Add source sheet.

## Research

About 100 sources, read with `trafilatura` or curl between Dec 8 and Dec 9, 2026. The full notes live outside the repo. These are the ones that changed a decision.

**Student and research tools**

- NoodleTools notecards: [overview](https://www.noodletools.com/overview/notes/), [help](https://noodletools.freshdesk.com/support/solutions/articles/6000244949-how-to-create-and-edit-a-source-citation), [school guide](https://phspatriots.libguides.com/noodletools/notecards), [G2 reviews](https://www.g2.com/products/noodle-tools/reviews_and_filters), [Common Sense teacher reviews](https://www.commonsense.org/education/reviews/3888347/teacher-reviews)
- ZoteroBib: [introduction](https://www.zotero.org/blog/introducing-zoterobib/), [FAQ](https://zbib.org/faq)
- MyBib: [site](https://www.mybib.com/), [2026 update](https://www.mybib.com/blog/a-2026-update) (free projects now expire after 3 days, which makes local-first a selling point), [review](https://www.sourcely.net/resources/mybib-review-features-limits-best-alternatives)
- Zotero 7 and 8: [7](https://www.zotero.org/blog/zotero-7/), [8](https://www.zotero.org/blog/zotero-8/), [PDF reader](https://www.zotero.org/support/pdf_reader), [reader source](https://github.com/zotero/reader)
- Zotero forums:
  - [highlight popup placement](https://forums.zotero.org/discussion/113387/zotero-pdf-reader-highlight-popup-location)
  - [page number offsets](https://forums.zotero.org/discussion/134193/page-numbers-running-offset-in-pdf-viewer)
  - [colour meaning](https://forums.zotero.org/discussion/comment/400177/)
- Readwise Reader: [highlights, tags and notes](https://docs.readwise.io/reader/docs/faqs/highlights-tags-notes)
- LiquidText and MarginNote: [comparison](https://paperlike.com/blogs/paperlikers-insights/liquidtext-vs-marginnote), [reviews](https://www.capterra.com/p/264823/Liquid-Text/reviews/), [highlighting with LiquidText](https://leancrew.com/all-this/2020/05/highlighting-with-highlights-and-liquidtext/)
- Calm apps:
  - [Things design study](https://blakecrosley.com/blog/design-study-things)
  - [Things 3 review](https://www.macstories.net/reviews/things-3-beauty-and-delight-in-a-task-manager/)
  - [Bear](https://www.macstories.net/stories/why-im-considering-bear-as-a-notes-app-replacement/)
  - [iA Writer focus mode](https://ia.net/writer/support/editor/focus-mode)
  - [Obsidian beginner failure patterns](https://forum.obsidian.md/t/observed-beginner-failure-patterns-proposal-minimal-mode-onboarding/111825)

**Reading and highlighting**

- Hypothes.is client: [adder (selection menu)](https://github.com/hypothesis/client/blob/main/src/annotator/adder.tsx), [highlighter](https://github.com/hypothesis/client/blob/main/src/annotator/highlighter.ts), [highlight styles](https://github.com/hypothesis/client/blob/main/src/styles/annotator/highlights.scss)
- [PDF.js viewer](https://github.com/mozilla/pdf.js/tree/master/web), [Microsoft Edge PDF quick menu](https://techcommunity.microsoft.com/t5/articles/introducing-quick-menu-for-pdf-text-annotations/m-p/2146481), [Google Drive PDF highlights](https://support.google.com/drive/answer/13207179?hl=en), [Apple Books highlights](https://support.apple.com/guide/books/highlight-or-underline-text-ibks3975f128/mac), [Medium highlights](https://help.medium.com/hc/en-us/articles/214406358-Highlights)
- WCAG 2.2:
  - [1.4.1 use of colour](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html)
  - [1.4.3 contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)
  - [1.4.11 non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)
  - [1.4.13 hover or focus](https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html)
  - [2.4.11 focus not obscured](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html)
  - [PDF17 page labels](https://www.w3.org/WAI/WCAG22/Techniques/pdf/PDF17)
- [DPUB: selecting and highlighting](https://www.w3.org/dpub/IG/wiki/Accessibility_When_Users_Select_and_Highlight_Text), [Adrian Roselli on `mark`](https://adrianroselli.com/tweaking-text-level-styles-reprised), MDN on [mix-blend-mode](https://developer.mozilla.org/en-US/docs/Web/CSS/mix-blend-mode), [forced-colors](https://developer.mozilla.org/en-US/docs/Web/CSS/@media/forced-colors) and the [Custom Highlight API](https://developer.mozilla.org/en-US/docs/Web/API/CSS_Custom_Highlight_API)
- Colour for categories:
  - [Okabe and Ito](https://jfly.uni-koeln.de/color/)
  - [Paul Tol](https://ftp.fau.de/cran/web/packages/khroma/vignettes/tol.html)
  - [EU data-vis guide](https://data.europa.eu/apps/data-visualisation-guide/colour-for-categories)
- [NN/g on skeleton screens](https://www.nngroup.com/articles/skeleton-screens/)

**Fonts on ChromeOS**

- ChromeOS: [fontconfig `local.conf`](https://chromium.googlesource.com/chromiumos/overlays/chromiumos-overlay/+/main/media-libs/fontconfig/files/local.conf) (Arimo and Tinos are the generic faces), [Chromium font render params](https://chromium.googlesource.com/chromium/src/+/main/ui/gfx/font_render_params_linux.cc) (slight autohinting)
- Families: [Literata](https://github.com/google/fonts/tree/main/ofl/literata), [Hanken Grotesk](https://github.com/google/fonts/tree/main/ofl/hankengrotesk), [Source Serif 4](https://github.com/google/fonts/tree/main/ofl/sourceserif4), [Atkinson Hyperlegible Next](https://github.com/google/fonts/blob/main/ofl/atkinsonhyperlegiblenext/article/ARTICLE.en_us.html), [Newsreader](https://pimpmytype.com/font/newsreader/), [Charis SIL](https://software.sil.org/charis/)
- Licensing and loading: [OFL on webfonts and Reserved Font Names](https://openfontlicense.org/webfonts-and-reserved-font-names/), [web.dev font best practices](https://web.dev/articles/font-best-practices), [`font-size-adjust`](https://developer.mozilla.org/en-US/docs/Web/CSS/font-size-adjust), [FreeType on hinting](https://freetype.org/freetype2/docs/hinting/text-rendering-general.html), [Type Network on optical sizes](https://typenetwork.com/articles/inside-the-fonts-optical-sizes)
