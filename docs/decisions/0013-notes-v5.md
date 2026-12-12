# 0013 V5 notes and questions

Status: accepted

## Packages

Both are in the v1 plan's "Dependencies to approve" table for V5, pinned exactly.

- `fractional-indexing` 4.0.0: order keys (VD6).
- `fast-check` 4.11.0, dev only: the order and convergence property tests.

## Order

A key goes between its neighbours after 4 random halvings toward one side of the gap, so two devices placing a note in the same gap rarely make the same key (under 150 of 1,000 pairs in the test). Lists sort by (key, id), so equal keys still give one order everywhere. A record with no key reads its id as the key; placing among keyless records gives them all keys first. A UUIDv7 id starts with a digit, so keyless records sort before keyed ones.

A note's key in a question's column lives in `doc.getMap('orders')` under `"<note> <question>"`, not in the filing. A key written into the filing rewrites the whole filing, and in Yjs that write beats another device's unfile of it, so the note came back. A filing made before keeps its own key until the note is next placed. Unsorted's key stays on the note. A backup refuses a key `placeAt` can't read, since one would make every later move in its column throw.

## Computed on read

Neither of these is written back, so two devices that disagree never fight over the stored value.

- **Primary question:** the stored choice while the note is filed under it and the question is live, else the earliest filed live question by (filedAt, id). Deleting a question writes nothing to its notes; restoring it brings back its filings and their primary.
- **Colour:** live questions in (createdAt, id) order keep their stored slot unless an earlier one holds it; those that lost theirs take the lowest free slots. A question past the eighth reads colour 0, is left out of `listQuestions` and can't take a filing. Its filings are kept but don't count: a note filed only there shows in Unsorted, and comes back under it when a slot opens. A backup checks the stored colour, not the 0.

## The ladder

`doc.getArray('ladder')`: topic, question and thesis steps, appended and never edited, so every version stays. Steps are copied on the way in and out, so changing a returned object never changes the stored one. Creating and renaming a question append a step.

## Speaker

Stored on the note as `{ name, original?: { author, title?, issued? } }`, a stub, not a source record. An original only ever cited through the secondary source has no entry of its own in the bibliography, so a source record would be one more thing to hide. Notes can't set one yet, and a note with one can't be copied, since the copy path doesn't write "quoted in" until V6. If V6's indirect-quote copy needs the original registered with citeproc, the stub converts to CSL as it is.

## The board

Drag files a note at the place it was dropped, between and within question columns. The ⋯ menu does the same in two clicks: "Move to" a question or Unsorted, Move up and Move down, then copy with citation and delete. A drop or a move counts places in the whole column, so a deleted source's hidden notes don't shift it. Picking a question in the sidebar switches back to By question. Grouped by source, there is no column to move from, so a move there leaves the note under that question alone, as Read's menu does. Drag is off there, and in a read-only tab.

Not built: the UI plan's error state on a card ("This file reads differently now."). Notes has no page text to check a note against; the reader lists the notes it can't place.
