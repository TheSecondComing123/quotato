import { readFileSync } from 'node:fs';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { replay } from './replay';
import { addByHand, addByPaste, addQuote, openSource, panel, row, rows, setStyle } from './sources';

type Case = Record<string, unknown> & { id: string };
const load = (f: string) => JSON.parse(readFileSync(`packages/fixtures/golden/${f}.json`, 'utf8')).cases as Case[];
const goldens = [...load('chicago17'), ...load('mla9'), ...load('chicago17-v1'), ...load('mla9-v1')];
const golden = (id: string) => goldens.find((c) => c.id === id) as Case & Record<string, never>;
const notes = load('notes') as (Case & {
  quote: string;
  source: Record<string, unknown>;
  locator: { label: string; value: string };
  mla: string;
  chicago: string;
})[];

// Golden plain text: tags removed, </p><p> turned into a blank line (notes.json). Goldens hold no entities.
const plain = (html: string) => html.replace(/<\/p><p>/g, '\n\n').replace(/<[^>]+>/g, '');

type W = { quotato: { lastCopy?: { html: string; text: string } } };
async function copied(page: Page, button: Locator) {
  await page.evaluate(() => {
    delete (window as unknown as W).quotato.lastCopy;
  });
  await button.click();
  await page.waitForFunction(() => (window as unknown as W).quotato.lastCopy);
  return page.evaluate(() => (window as unknown as W).quotato.lastCopy as { html: string; text: string });
}

async function newProject(page: Page, title: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill(title);
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: /^Sources/ }).click();
  // Home has a paste box too: wait for Sources before typing.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sources');
}

test.beforeEach(async ({ context }) => {
  await replay(context);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
});

test('create, list, open and reload a project; Quick cite stays out of the list', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('No projects yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'New project' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open a backup' })).toBeVisible();

  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('History Day 2027');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const url = page.url();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('History Day 2027');
  await page.goto('/');
  await page.getByRole('link', { name: 'History Day 2027' }).click();
  await expect(page).toHaveURL(url);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('History Day 2027');
});

test('Start lists projects most recently opened first, with their source and note counts', async ({ page }) => {
  await newProject(page, 'Older');
  const older = new URL(page.url()).searchParams.get('id');
  await page.getByLabel('Paste a DOI, ISBN or web address').fill('10.1353/cj.2011.0009');
  await page.getByLabel('Paste a DOI, ISBN or web address').press('Enter');
  await expect(panel(page).locator('[data-mode=entry] .q-cite')).toContainText('Frost, Jennifer.');
  await addQuote(page, 'A quote', '90');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await newProject(page, 'Newer');
  // Older was last opened on Nov 3.
  await page.evaluate(
    (id) => localStorage.setItem(`quotato:opened:${id}`, String(new Date(2026, 10, 3).getTime())),
    older,
  );
  await page.goto('/');
  const projects = page.getByRole('complementary', { name: 'Your projects' }).getByRole('link');
  const today = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  await expect(projects).toHaveText([
    new RegExp(`Newer\\s*Nothing added yet, opened ${today}`),
    /Older\s*1 source, 1 note, opened Nov 3/,
  ]);
  await projects.filter({ hasText: 'Older' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Older');
  await page.goto('/');
  await expect(projects).toHaveText([
    new RegExp(`Older\\s*1 source, 1 note, opened ${today}`),
    new RegExp(`Newer\\s*Nothing added yet, opened ${today}`),
  ]);
});

test('manual forms for a book, an interview and a journal article render to their goldens', async ({ page }) => {
  await newProject(page, 'Forms');
  let form = await addByHand(page);
  await form.getByLabel('Author 1 first name').fill('Alex');
  await form.getByLabel('Author 1 last name').fill('Kershaw');
  await form.getByLabel('Title').fill("The Bedford Boys: One American Town's Ultimate D-Day Sacrifice");
  await form.getByLabel('Publisher').fill('Da Capo Press');
  await form.getByLabel('City').fill('Cambridge');
  await form.getByLabel('Year').fill('2003');
  await form.getByRole('button', { name: 'Save source' }).click();
  await setStyle(page, 'Chicago 17 notes');
  const kershaw = await openSource(page, 'The Bedford Boys');
  const k = golden('chi-kershaw-book-one-author');
  await expect(kershaw.locator('[data-mode=bibliography] .q-cite')).not.toBeEmpty();
  expect(await copied(page, kershaw.locator('[data-mode=bibliography] button'))).toEqual({
    html: k.bibliography,
    text: plain(k.bibliography),
  });
  await kershaw.getByLabel('Page for in-text and notes').fill(k.noteFull.locator.value);
  expect((await copied(page, kershaw.locator('[data-mode=noteFull] button'))).html).toBe(k.noteFull.html);
  // After the first full note, the note defaults to Short.
  await kershaw.getByLabel('Page for in-text and notes').fill(k.noteShort.locator.value);
  expect((await copied(page, kershaw.locator('[data-mode=noteShort] button'))).html).toBe(k.noteShort.html);

  form = await addByHand(page);
  await form.getByLabel('Kind', { exact: true }).selectOption('interview');
  await form.getByLabel('Person interviewed first name').fill('Matthew');
  await form.getByLabel('Person interviewed last name').fill('Johnson');
  await form.getByLabel('Kind of interview').selectOption('telephone interview');
  await form.getByLabel('Year').fill('2012');
  await form.getByLabel('Month or season').selectOption('5');
  await form.getByLabel('Day').fill('1');
  await form.getByRole('button', { name: 'Save source' }).click();
  const johnson = await openSource(page, 'Johnson');
  const j = golden('chi-johnson-telephone-interview');
  await expect(johnson.locator('[data-mode=bibliography] .q-cite')).not.toBeEmpty();
  expect((await copied(page, johnson.locator('[data-mode=bibliography] button'))).html).toBe(j.bibliography);
  expect((await copied(page, johnson.locator('[data-mode=noteFull] button'))).html).toBe(j.noteFull.html);

  await setStyle(page, 'MLA 9');
  form = await addByHand(page);
  await form.getByLabel('Kind', { exact: true }).selectOption('article-journal');
  await form.getByLabel('Author 1 first name').fill('Jennifer');
  await form.getByLabel('Author 1 last name').fill('Frost');
  const f = golden('mla-frost-journal-season');
  await form.getByLabel('Title').fill(f.input.title);
  await form.getByLabel('Journal').fill('Cinema Journal');
  await form.getByLabel('Volume').fill('50');
  await form.getByLabel('Issue').fill('2');
  await form.getByLabel('Pages').fill('84-103');
  await form.getByLabel('Year').fill('2011');
  await form.getByLabel('Month or season').selectOption('s4');
  await form.getByRole('button', { name: 'Save source' }).click();
  const frost = await openSource(page, 'Hollywood Gossip');
  await expect(frost.locator('[data-mode=entry] .q-cite')).not.toBeEmpty();
  expect(await copied(page, frost.locator('[data-mode=entry] button'))).toEqual({
    html: f.entry,
    text: plain(f.entry),
  });
});

test('the guided forms for a letter in an archive and a posted video render to their goldens', async ({ page }) => {
  await newProject(page, 'Kinds');
  let form = await addByHand(page);
  await form.getByLabel('Kind', { exact: true }).selectOption('personal_communication');
  await form.getByLabel('Author 1 first name').fill('Thomas Hart');
  await form.getByLabel('Author 1 last name').fill('Benton');
  await form.getByLabel(/^What it is/).fill('Letter');
  await form.getByLabel('Written to').fill('Charles Fremont');
  await form.getByLabel(/^Format/).fill('Manuscript');
  await form.getByLabel('Collection').fill('John Charles Fremont Papers');
  await form.getByLabel('Archive or library holding it').fill('Southwest Museum Library');
  await form.getByLabel('City').fill('Los Angeles');
  await form.getByLabel('Year', { exact: true }).fill('1847');
  await form.getByLabel('Month or season').selectOption('6');
  await form.getByLabel('Day', { exact: true }).fill('22');
  await form.getByRole('button', { name: 'Save source' }).click();
  const benton = await openSource(page, 'Benton');
  const b = golden('mla-benton-letter-archive');
  await expect(benton.locator('[data-mode=entry] .q-cite')).not.toBeEmpty();
  expect((await copied(page, benton.locator('[data-mode=entry] button'))).html).toBe(b.entry);

  await setStyle(page, 'Chicago 17 notes');
  form = await addByHand(page);
  await form.getByLabel('Kind', { exact: true }).selectOption('motion_picture');
  const h = golden('chi-history-youtube-video');
  await form.getByLabel('Title').fill('How WWII and Vietnam Veterans Were Treated Differently');
  await form.getByLabel('Shortened for notes').fill('WWII and Vietnam Veterans');
  await form.getByLabel(/^Format/).fill('Video file');
  await form.getByLabel('Length').fill('5:01');
  await form.getByLabel(/^Site it/).fill('YouTube');
  await form.getByLabel('Uploaded by').fill('HISTORY');
  await form.getByLabel('Posted year').fill('2019');
  await form.getByLabel('Posted month').selectOption('3');
  await form.getByLabel('Posted day').fill('8');
  await form.getByLabel('URL').fill('https://www.youtube.com/watch?v=7xIWHIYVE8I');
  await form.getByRole('button', { name: 'Save source' }).click();
  const history = await openSource(page, 'Veterans');
  await expect(history.locator('[data-mode=bibliography] .q-cite')).not.toBeEmpty();
  expect((await copied(page, history.locator('[data-mode=bibliography] button'))).html).toBe(h.bibliography);
  expect((await copied(page, history.locator('[data-mode=noteFull] button'))).html).toBe(h.noteFull.html);
});

test('a letter filed in a collection is cited with the collection’s archive', async ({ page }) => {
  await newProject(page, 'Collections');
  let form = await addByHand(page);
  await form.getByLabel('Kind', { exact: true }).selectOption('collection');
  await form.getByLabel('Name of the collection').fill('John Charles Fremont Papers');
  await form.getByLabel('Archive or library holding it').fill('Southwest Museum Library');
  await form.getByLabel('City').fill('Los Angeles');
  await form.getByRole('button', { name: 'Save source' }).click();

  form = await addByHand(page);
  await form.getByLabel('Kind', { exact: true }).selectOption('personal_communication');
  await form.getByLabel('Author 1 first name').fill('Thomas Hart');
  await form.getByLabel('Author 1 last name').fill('Benton');
  await form.getByLabel(/^What it is/).fill('Letter');
  await form.getByLabel('Written to').fill('Charles Fremont');
  await form.getByLabel(/^Format/).fill('Manuscript');
  await form.getByLabel('Part of a collection').selectOption({ label: 'John Charles Fremont Papers' });
  await form.getByLabel('Year', { exact: true }).fill('1847');
  await form.getByLabel('Month or season').selectOption('6');
  await form.getByLabel('Day', { exact: true }).fill('22');
  await form.getByRole('button', { name: 'Save source' }).click();
  const benton = await openSource(page, 'Benton');
  await expect(benton.getByText('In John Charles Fremont Papers')).toBeVisible();
  await expect(benton.locator('[data-mode=entry] .q-cite')).not.toBeEmpty();
  expect((await copied(page, benton.locator('[data-mode=entry] button'))).html).toBe(
    golden('mla-benton-letter-archive').entry,
  );
  const papers = await openSource(page, 'John Charles Fremont Papers');
  await expect(papers.getByText('Item here: Benton')).toBeVisible();
});

test('a 404 leads to the form prefilled with the DOI, and saving keeps it typed', async ({ page }) => {
  await newProject(page, 'Lookups');
  await page.getByLabel('Paste a DOI, ISBN or web address').fill('10.9999/does.not.exist');
  await page.getByLabel('Paste a DOI, ISBN or web address').press('Enter');
  await panel(page).getByRole('button', { name: 'Fill in by hand' }).click();
  const form = page.locator('form.source-form');
  await expect(form.getByLabel('Kind', { exact: true })).toHaveValue('article-journal');
  await expect(form.getByLabel('DOI', { exact: true })).toHaveValue('10.9999/does.not.exist');
  await form.getByLabel('Author 1 first name').fill('Ada');
  await form.getByLabel('Author 1 last name').fill('Byron');
  await form.getByLabel('Title').fill('Notes on the Engine');
  await form.getByLabel('Journal').fill('Scientific Memoirs');
  await form.getByLabel('Year').fill('1843');
  await form.getByRole('button', { name: 'Save source' }).click();
  const entry = (await openSource(page, 'Notes on the Engine')).locator('[data-mode=entry] .q-cite');
  await expect(entry).toHaveText(
    'Byron, Ada. “Notes on the Engine.” Scientific Memoirs, 1843, https://doi.org/10.9999/does.not.exist.',
  );
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(entry).not.toBeEmpty();
  await expect(page.getByText('We couldn’t find this one')).toHaveCount(0);
});

test('a title-only edit keeps the looked-up fields, and the DOI still finds the source', async ({ page }) => {
  await newProject(page, 'Edits');
  await page.getByLabel('Paste a DOI, ISBN or web address').fill('10.1353/cj.2011.0009');
  await page.getByLabel('Paste a DOI, ISBN or web address').press('Enter');
  const p = panel(page);
  await expect(p.locator('[data-mode=entry] .q-cite')).toContainText('Frost, Jennifer.');
  await p.getByRole('button', { name: 'Edit details' }).click();
  const form = page.locator('form.source-form');
  await form.getByLabel('Title').fill('Hollywood Gossip as a Public Sphere');
  await form.getByRole('button', { name: 'Save source' }).click();
  const field = (name: string) => p.locator(`dt:text-is("${name}") + dd`);
  await expect(field('Title')).toContainText('you typed');
  await expect(field('Author')).toContainText('looked up');
  await expect(field('In')).toContainText('looked up');
  await addByPaste(page, '10.1353/cj.2011.0009');
  await expect(rows(page)).toHaveCount(1);
  await expect(p.getByText('You already have this one')).toBeVisible();
});

test('Save as a project moves sources with their lookups pending; the results land in the new project', async ({
  page,
  context,
}) => {
  let release = () => {};
  const held = new Promise<void>((r) => {
    release = r;
  });
  await replay(context, () => held);
  await page.goto('/');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  for (const doi of ['10.1353/cj.2011.0009', '10.1353/sor.2004.0067']) {
    await page.getByLabel('Paste a DOI, ISBN or web address').fill(doi);
    await page.getByLabel('Paste a DOI, ISBN or web address').press('Enter');
  }
  await expect(rows(page).filter({ hasText: 'Looking it up…' })).toHaveCount(2);

  await page.getByRole('button', { name: 'Save as a project' }).click();
  await page.getByLabel('Project title').fill('Moved');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Moved');
  await page.getByRole('link', { name: /^Sources/ }).click();
  await expect(page.getByText('Looking up 10.1353/cj.2011.0009…')).toBeVisible();
  release();
  await expect(rows(page)).toHaveCount(2);
  await expect(panel(page).locator('[data-mode=entry] .q-cite')).toContainText('Frost, Jennifer.');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const project = page.url();

  await page.goto('/');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await page.goto(project);
  await expect(rows(page)).toHaveCount(2);
  await expect(panel(page).locator('[data-mode=entry] .q-cite')).toContainText('Frost, Jennifer.');
});

test('an attached PDF survives reload, and the same file attached twice is stored once', async ({ page }) => {
  await newProject(page, 'Files');
  const form = await addByHand(page);
  await form.getByLabel('Title').fill('The Souls of Black Folk');
  await form.getByRole('button', { name: 'Save source' }).click();
  const souls = panel(page);
  const input = souls.getByLabel('Attach a PDF');
  const pdf = 'packages/fixtures/pdfs/souls-of-black-folk-1903.pdf';
  for (let i = 0; i < 2; i++) {
    await input.setInputFiles(pdf);
    await expect(input).toHaveValue(''); // cleared once the file and its reference are written
  }
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(souls.locator('ul.files li')).toHaveText(['souls-of-black-folk-1903.pdf Read']);
  const projectId = new URL(page.url()).searchParams.get('id') as string;
  const stored = await page.evaluate(
    (id) =>
      new Promise<number>((resolve) => {
        const r = indexedDB.open('quotato-files');
        r.onsuccess = () => {
          const range = IDBKeyRange.bound(`${id}:`, `${id}:￿`);
          const c = r.result.transaction('blobs').objectStore('blobs').count(range);
          c.onsuccess = () => resolve(c.result);
        };
      }),
    projectId,
  );
  expect(stored).toBe(1);
});

for (const c of notes) {
  test(`${c.id}: a typed note copies with its citation, byte for byte`, async ({ page }) => {
    await newProject(page, c.id);
    const { id: _, ...csl } = c.source;
    await page.evaluate((csl) => {
      const q = (
        window as unknown as {
          quotato: { session: { write(fn: (d: unknown) => void): void }; createSource(d: unknown, i: unknown): string };
        }
      ).quotato;
      q.session.write((doc) => q.createSource(doc, { csl }));
    }, csl);
    const li = panel(page);
    await expect(li.locator('[data-mode=entry] .q-cite')).not.toBeEmpty();
    await addQuote(page, c.quote, c.locator.value);
    // The first button of the note; its label turns to "Copied" after a copy.
    const copy = li.locator('li[data-note] button').first();
    await expect(copy).toHaveText('Copy with citation');
    expect(await copied(page, copy)).toEqual({ html: c.mla, text: plain(c.mla) });
    await setStyle(page, 'Chicago 17 notes');
    await expect(li.locator('[data-mode=noteFull] .q-cite')).not.toBeEmpty();
    expect(await copied(page, copy)).toEqual({ html: c.chicago, text: plain(c.chicago) });
  });
}

test('a cancelled quote stays with its source, and a filter that hides the open source moves the panel', async ({
  page,
}) => {
  await newProject(page, 'Drafts');
  for (const title of ['Alpha', 'Beta']) {
    const form = await addByHand(page);
    await form.getByLabel('Title').fill(title);
    await form.getByRole('button', { name: 'Save source' }).click();
  }
  const sheet = page.getByRole('dialog');
  await (await openSource(page, 'Alpha')).getByRole('button', { name: 'Add a quote' }).click();
  await sheet.getByLabel('Quote', { exact: true }).fill('Not for Beta.');
  await sheet.getByLabel('Page of the quote').fill('9');
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  await (await openSource(page, 'Beta')).getByRole('button', { name: 'Add a quote' }).click();
  await expect(sheet.getByLabel('Quote', { exact: true })).toHaveValue('');
  await expect(sheet.getByLabel('Page of the quote')).toHaveValue('');
  await sheet.getByRole('button', { name: 'Cancel' }).click();

  // The row's own Add a quote writes to its row, not to the source open beside it.
  const alpha = await openSource(page, 'Alpha');
  await row(page, 'Beta').getByRole('button', { name: 'Add a quote' }).click();
  await sheet.getByLabel('Quote', { exact: true }).fill('For Beta.');
  await sheet.getByRole('button', { name: 'Add note' }).click();
  await expect(alpha.locator('li[data-note]')).toHaveCount(0);
  await expect((await openSource(page, 'Beta')).locator('li[data-note] q')).toHaveText(['For Beta.']);

  await openSource(page, 'Alpha');
  await alpha.getByRole('group', { name: 'Primary or secondary' }).getByRole('button', { name: 'Primary' }).click();
  await openSource(page, 'Beta');
  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Primary' }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(panel(page)).toHaveAttribute(
    'data-source',
    (await row(page, 'Alpha').getAttribute('data-source')) as string,
  );
});

test('a deleted note is gone, after a reload too', async ({ page }) => {
  await newProject(page, 'Notes');
  const form = await addByHand(page);
  await form.getByLabel('Title').fill('Poetics');
  await form.getByRole('button', { name: 'Save source' }).click();
  const li = panel(page);
  for (const quote of ['Keep this one.', 'Delete this one.']) await addQuote(page, quote);
  await li.locator('li[data-note]', { hasText: 'Delete this one.' }).getByRole('button', { name: 'Delete' }).click();
  await expect(li.locator('li[data-note] q')).toHaveText(['Keep this one.']);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(li.locator('li[data-note] q')).toHaveText(['Keep this one.']);
});

test('a quote typed from a print book starts on the page of the last one', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Print');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByRole('link', { name: /^Sources/ }).click();
  const form = await addByHand(page);
  await form.getByLabel('Title', { exact: true }).fill('A print book');
  await form.getByRole('button', { name: 'Save source' }).click();
  await openSource(page, 'A print book');
  await addQuote(page, 'First words', '112');
  await panel(page).getByRole('button', { name: 'Add a quote' }).click();
  await expect(page.getByRole('dialog').getByLabel('Page of the quote')).toHaveValue('112');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  // The newest quote's page, wherever Notes has put it.
  await addQuote(page, 'Later words', '47');
  await page.getByRole('link', { name: /^Notes/ }).click();
  await page
    .locator('article[data-note]', { hasText: 'Later words' })
    .getByRole('button', { name: 'Note actions' })
    .click();
  await page.getByRole('menuitem', { name: 'Move up' }).click();
  await expect(page.locator('article[data-note]')).toHaveText([/Later words/, /First words/]);
  await page.getByRole('link', { name: /^Sources/ }).click();
  await openSource(page, 'A print book');
  await panel(page).getByRole('button', { name: 'Add a quote' }).click();
  await expect(page.getByRole('dialog').getByLabel('Page of the quote')).toHaveValue('47');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  // Only a book: another kind of source opens its next quote with no page.
  await panel(page).getByRole('button', { name: 'Edit details' }).click();
  await page.locator('form.source-form').getByLabel('Kind', { exact: true }).selectOption('article-journal');
  await page.locator('form.source-form').getByRole('button', { name: 'Save source' }).click();
  await openSource(page, 'A print book');
  await panel(page).getByRole('button', { name: 'Add a quote' }).click();
  await expect(page.getByRole('dialog').getByLabel('Page of the quote')).toHaveValue('');
});
