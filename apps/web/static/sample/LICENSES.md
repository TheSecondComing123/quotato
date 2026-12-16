# Sample project files

What "Explore a sample project" on Start loads (`src/lib/sample.ts`). Both files are copied from `packages/fixtures`.

| File | Source | Licence | Role |
| --- | --- | --- | --- |
| `brown-v-board.pdf` | *Brown v. Board of Education*, 347 U.S. 483 (1954), [Library of Congress, U.S. Reports](https://www.loc.gov/item/usrep347483/); the same bytes as `packages/fixtures/pdfs/us-reports-347-483-brown-v-board.pdf` | Public domain (U.S. government work) | the sample's attached file: a scan with a text layer |
| `brown-v-board.pages.json` | The text of that file, 14 pages, as extractor 1 reads it: `us-reports-347-483-brown-v-board.pdf` in `packages/fixtures/anchoring/pagetext-e1.json` | Same as the PDF | the page text the sample's highlights are anchored in |

The service worker precaches both with the rest of `static/` (decision 0017): 0.5 MB on top of 7, so the sample opens offline like the rest of the app.
