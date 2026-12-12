# 0015 V7 checks

Status: accepted

## The six checks

Each one follows the rule its fixture's `about` froze (packages/fixtures/checks), nothing wider.

- **Q004** (Fix, on a note): the captured passage sits inside quotation marks on its page (the last mark before it opens, and the next closing mark is at or past its end) and the note has no speaker. Straight marks open after a space, a line end, a bracket or a dash and close anywhere else; single marks are left out, being apostrophes as often. It reads the page's stored text, which lives outside the doc, so the app adds the text of each noted page to the snapshot (`Snapshot.pages`, keyed `blob:extractor:page`). A file whose text the reader hasn't stored yet leaves Q004 quiet. No fix: the student adds who said it.
- **Q005** (Suggest): a typed title in all capitals or all lowercase, two words or more. MLA and Chicago set title case themselves, so that's all they can't recover. The fix converts to title case (articles, coordinating conjunctions and prepositions lowercase, except first, last, after a colon or a hyphen), which the student confirms by pressing it (VD7). A stored title is CSL markup, so only its words are read and recased, never `&amp;` or `<i>`; a short title in the same wrong case is recased with it, as the form recases one cut from the title. APA's sentence case waits for V9.
- **Q006** (Suggest): a byline's "By", a person's name in capitals (initials aside), a web source crediting the website itself (MLA leaves an organization that's also the publisher out of the author), or a site account (admin, staff, editor, webmaster). The finding carries which, for its words. No fix.
- **Q007** (Suggest): a web page, post or blog post with neither a date nor an access date. Other undated types are Q001's.
- **Q008** (Suggest): a link with a DOI in it and no DOI given, unless the link is a DOI link (doi.org, dx., www.). The link is read decoded; trailing punctuation goes, a closing bracket only if the DOI has no opening one. The fix adds the DOI and its dedup key (`ids.doi`) together, as the form does, so a later paste of it finds the source; both styles then print the DOI in place of the link. A DOI with a second slash can't be told from the path after it (oxfordre's links), nor one ending in a file extension from the file, so those get no fix. Q009 now also reads www.doi.org links as DOIs, dropping a fragment or trailing slash as it does for pages.
- **Q010** (Fix): in an NHD project, a source with no role. An item takes its live collection's; once the collection is deleted the item is listed alone and needs its own.

## Where they show

Fix findings show where they did: Quick cite (two at most), Sources, the check panel. Suggestions show only in the Bibliography check panel, after "Check my bibliography" or any export, and only until the page is left; an export never waits on them. Either one runs the checks again (picking up page text stored since, or a worker that died) and the panel says "Checking…" until they're back. Every checked source is in the panel, items in a collection too: they're left out of the list but still exported and cited in notes. Nothing shows in Read or New note (quiet while capturing). The check panel groups by source: the source's findings, then each of its notes' findings under the quote, then suggestions. Q010 is shown as the panel's role row, which has the Primary and Secondary buttons, so it's counted once whether or not the list is split. Dismissals are keyed by code and target, held while the target's fingerprint stays the same (R11, unchanged).

## The gate

`pnpm holdout` widens to all ten codes, and the real holdout's own false-flag rate is asserted apart from the pooled one, as the exit counts it. Recall is per code on the fixtures (APA cases skipped). False flags count across the holdout's clean entries, every entry taken as typed by the student, with every code running; holdout-labels.json's three Q008 hits are expected, not false. Each fixture file's quiet cases are judged on the codes that file labels: the PoC's four for its files, each V7 file its own code (q007-08's missing date is Q001's, as q007.json says; q003-n6, JSTOR's undated page crediting JSTOR, was labelled for the PoC codes and is flagged by Q006 and Q007 as their rules say).
