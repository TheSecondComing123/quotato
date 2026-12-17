import { expect, type Page, test } from '@playwright/test';
import { frameOf, openInReader, saveSelection, selectQuote } from './anchor';
import { addByHand, addQuote, openSource, panel, rows, select } from './sources';

// M4 step 5: findings inline on Quick cite (Start) and the source list, with an icon and words; a fix and a
// dismissal (R11) persist and a dismissed finding returns when its source changes.

const saved = (page: Page) => expect(page.getByText('Saved', { exact: true })).toBeVisible();
const form = (page: Page) => page.locator('form.source-form');

type Book = { last: string; title: string; publisher?: string; year: string };

async function addBook(
  page: Page,
  fields: Book,
  open = () => page.getByRole('button', { name: 'Fill in by hand' }).click(),
) {
  await open();
  await form(page).getByLabel('Author 1 last name').fill(fields.last);
  await form(page).getByLabel('Title').fill(fields.title);
  if (fields.publisher) await form(page).getByLabel('Publisher').fill(fields.publisher);
  await form(page).getByLabel('Year').fill(fields.year);
  await form(page).getByRole('button', { name: 'Save source' }).click();
}

test('Quick cite: fix Q003, dismiss Q001, and Q001 returns after an edit', async ({ page }) => {
  await page.goto('/');
  await saved(page);

  await addBook(page, { last: 'Ishiguro', title: 'Never Let Me Go', publisher: 'JSTOR', year: '2005' });
  const li = page.locator('li[data-source]');
  const findings = li.locator('ul.findings > li');
  await expect(findings).toHaveCount(1);
  await expect(findings).toHaveText(/JSTOR is where you found it, not who published it\./);

  await findings.getByRole('button', { name: 'Move it to where you found it' }).click();
  await expect(findings).toHaveCount(1);
  await expect(findings).toHaveText(/Missing publisher\. It's usually on the title page\./);
  // Where the forms keep a database. MLA has no DOI or URL to put it beside, so it follows the date.
  await expect(li.locator('[data-mode=entry] .citation')).toHaveText('Ishiguro. Never Let Me Go. 2005, JSTOR.');
  type W = { quotato: { session: { doc: { getMap(n: string): { toJSON(): Record<string, { csl: object }> } } } } };
  const csl = await page.evaluate(
    () => Object.values((window as unknown as W).quotato.session.doc.getMap('sources').toJSON())[0]?.csl,
  );
  expect(csl).toMatchObject({ archive: 'JSTOR' });
  expect(csl).not.toHaveProperty('publisher');

  await findings.getByRole('button', { name: 'Ignore' }).click();
  await expect(findings).toHaveCount(0);
  await saved(page);
  await page.reload();
  await saved(page);
  await expect(li.locator('[data-mode=entry] .citation')).not.toBeEmpty();
  await expect(findings).toHaveCount(0);

  await li.getByRole('button', { name: 'Edit' }).click();
  await form(page).getByLabel('Title').fill('Never Let Me Go: A Novel');
  await form(page).getByRole('button', { name: 'Save source' }).click();
  await expect(findings).toHaveText(/Missing publisher/);

  await li.getByRole('button', { name: 'Edit' }).click();
  await form(page).getByLabel('Publisher').fill('Vintage International');
  await form(page).getByRole('button', { name: 'Save source' }).click();
  await expect(li.locator('[data-mode=entry] .citation')).toContainText('Vintage');
  await expect(findings).toHaveCount(0);
});

test('source list: a quote with no page, and the same book added twice', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Checks');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await saved(page);
  await page.getByRole('link', { name: /^Sources/ }).click();

  const book = { last: 'Trouillot', title: 'Silencing the Past', publisher: 'Beacon Press', year: '1995' };
  const byHand = () => addByHand(page).then(() => undefined);
  await addBook(page, book, byHand);
  const first = await openSource(page, book.title);
  await expect(first.locator('[data-mode=entry] .citation')).not.toBeEmpty();
  await expect(page.locator('ul.findings')).toHaveCount(0);

  await addQuote(page, 'The ultimate mark of power may be its invisibility.');
  const note = first.locator('li[data-note]');
  await expect(note.locator('[data-finding=Q002]')).toHaveText(/Add the page this quote is on\./);
  await expect(rows(page).first()).toContainText('Needs a fix');

  await addBook(page, book, byHand);
  const [a, b] = await rows(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-source')));
  // The panel follows the new source; the first one has no duplicate finding of its own.
  await expect(page.locator(`aside[data-source="${b}"] [data-finding=Q009]`)).toHaveText(
    /You added this source twice\./,
  );
  const firstPanel = await select(page, rows(page).first());
  await expect(firstPanel).toHaveAttribute('data-source', a as string);
  await expect(firstPanel.locator('[data-finding=Q009]')).toHaveCount(0);
});

// V7: Q004 on a note captured inside the source's quotation marks, quiet while capturing; suggestions in the
// Bibliography check panel only once asked for or after an export; Q010 in an NHD project.

const BROWN = 'packages/fixtures/pdfs/us-reports-347-483-brown-v-board.pdf';

test('a passage the source quotes asks who said it, in Sources and the check panel, not while reading', async ({
  page,
}) => {
  test.slow();
  await openInReader(page, BROWN);
  // q004-02: the Court quoting McLaurin. q004-07: the Court's own words.
  const quoted = 'his ability to study, to engage in discussions and exchange views with other students';
  expect(await selectQuote(frameOf(page), 11, quoted)).toBe(true);
  const note = await saveSelection(page);
  expect(await selectQuote(frameOf(page), 13, 'Separate educational facilities are inherently unequal.')).toBe(true);
  const own = await saveSelection(page);
  await page.waitForTimeout(500);
  await expect(page.locator('[data-finding]')).toHaveCount(0);

  await page.getByRole('link', { name: /^Sources/ }).click();
  await select(page, rows(page).first());
  const finding = panel(page).locator(`li[data-note="${note.id}"] [data-finding=Q004]`);
  await expect(finding).toHaveText(/The source is quoting someone here\. Add who said it/);
  await expect(panel(page).locator(`li[data-note="${own.id}"] [data-finding=Q004]`)).toHaveCount(0);

  await page
    .getByRole('navigation')
    .getByRole('link', { name: /^Bibliography/ })
    .click();
  const group = page.getByRole('complementary').locator('section.group');
  await expect(group.locator('.quote')).toContainText('his ability to study');
  await expect(group.locator('[data-finding=Q004]')).toBeVisible();

  // Who said it, set on the note: the finding goes.
  await page.evaluate((id) => {
    type H = { session: { write(f: (d: unknown) => void): void }; setSpeaker(d: unknown, n: string, s: object): void };
    const h = (window as unknown as { quotato: H }).quotato;
    h.session.write((doc) => h.setSpeaker(doc, id, { name: 'McLaurin v. Oklahoma State Regents' }));
  }, note.id);
  await expect(group.locator('[data-finding=Q004]')).toHaveCount(0);
});

type Hook = {
  session: { write(fn: (doc: { getMap(n: string): { set(k: string, v: unknown): void } }) => void): void };
  createSource(doc: unknown, init: object): string;
  setSourceFields(doc: unknown, id: string, fields: object): void;
};

async function bibliography(page: Page, setup: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Checks');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await saved(page);
  await page.evaluate((setup) => {
    const h = (window as unknown as { quotato: Hook }).quotato;
    // biome-ignore lint/correctness/noUnusedFunctionParameters: the setup string reads h and doc
    h.session.write((doc) => {
      // biome-ignore lint/security/noGlobalEval: the test's own setup string
      eval(setup);
    });
  }, setup);
  await saved(page);
  await page
    .getByRole('navigation')
    .getByRole('link', { name: /^Bibliography/ })
    .click();
  await expect(page).toHaveURL(/\/p\/bibliography\//);
}

const NEVER = `h.createSource(doc, {
  csl: { type: 'book', title: 'NEVER LET ME GO', author: [{ family: 'Ishiguro', given: 'Kazuo' }],
    publisher: 'Vintage International', issued: { 'date-parts': [[2005]] } },
  provenance: { title: 'typed' },
});`;

test('suggestions wait for Check my bibliography or an export, and a fix or Ignore sticks', async ({ page }) => {
  await bibliography(page, NEVER);
  const aside = page.getByRole('complementary');
  const q005 = aside.locator('[data-finding=Q005]');
  await expect(page.locator('[data-entry]')).toContainText('NEVER LET ME GO');
  await expect(aside.getByText('Every citation checks out.')).toBeVisible();
  await expect(q005).toHaveCount(0);

  await aside.getByRole('button', { name: 'Check my bibliography' }).click();
  await expect(aside.getByText('1 suggestion')).toBeVisible();
  await expect(q005).toHaveText(/This title is in all capitals\./);
  await expect(aside.getByText('Every citation checks out.')).toBeVisible(); // a suggestion is not a fix
  await q005.getByRole('button', { name: 'Change to title case' }).click();
  await expect(page.locator('[data-entry]')).toContainText('Never Let Me Go');
  await expect(aside.getByText('No suggestions')).toBeVisible();

  // An export shows them too, and goes ahead.
  await page.evaluate(() => {
    type H = Hook & { session: { doc: { getMap(n: string): { toJSON(): Record<string, unknown> } } } };
    const h = (window as unknown as { quotato: H }).quotato;
    h.session.write((doc) => {
      h.createSource(doc, {
        csl: {
          type: 'webpage',
          title: 'Foot-Binding',
          author: [{ literal: 'By Mark Cartwright' }],
          'container-title': 'World History Encyclopedia',
          URL: 'https://www.worldhistory.org/Foot-Binding/',
        },
      });
    });
  });
  await saved(page);
  await page.reload();
  await expect(page.locator('[data-entry]')).toHaveCount(2);
  await expect(aside.locator('[data-finding]')).toHaveCount(0);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByRole('menuitem', { name: /web page/i }).click();
  await download;
  const q006 = aside.locator('[data-finding=Q006]');
  await expect(q006).toHaveText(/Leave “By” out of the author’s name\./);
  await expect(aside.locator('[data-finding=Q007]')).toHaveText(/This page has no date\./);
  await expect(aside.getByText('2 suggestions')).toBeVisible();

  await q006.getByRole('button', { name: 'Ignore' }).click();
  await expect(q006).toHaveCount(0);
  await saved(page);
  await page.reload();
  await aside.getByRole('button', { name: 'Check my bibliography' }).click();
  await expect(aside.getByText('1 suggestion')).toBeVisible();
  await expect(q006).toHaveCount(0);
});

test('an NHD project asks each source for primary or secondary, once, with the buttons', async ({ page }) => {
  await bibliography(page, `doc.getMap('meta').set('nhd', { requiredTerms: [] }); ${NEVER}`);
  const aside = page.getByRole('complementary');
  // Split is on for NHD; the role row stands for Q010, counted once.
  await expect(aside.getByRole('button', { name: '1 citation needs a fix' })).toBeVisible(); // the role and the annotation, one source
  await expect(aside.getByText('Not marked primary or secondary')).toHaveCount(1);
  await page.getByLabel('Split primary and secondary').uncheck();
  await expect(aside.getByText('Not marked primary or secondary')).toHaveCount(1);
  await aside.getByRole('button', { name: 'Primary' }).click();
  await expect(aside.getByText('Not marked primary or secondary')).toHaveCount(0);

  await page.getByRole('link', { name: /^Sources/ }).click();
  await expect(panel(page).locator('[data-finding=Q010]')).toHaveCount(0);
});

test('a source inside a collection, left out of the list, still gets its suggestions', async ({ page }) => {
  await bibliography(
    page,
    `const maps = h.createSource(doc, { csl: { type: 'collection', title: 'Liberia Maps', archive: 'Library of Congress' } });
    const item = h.createSource(doc, { csl: { type: 'map', title: 'THE REPUBLIC OF LIBERIA', issued: { 'date-parts': [[1830]] } },
      provenance: { title: 'typed' } });
    h.setSourceFields(doc, item, { collectionId: maps });`,
  );
  const aside = page.getByRole('complementary');
  await expect(page.locator('[data-entry]')).toHaveCount(1);
  await aside.getByRole('button', { name: 'Check my bibliography' }).click();
  const group = aside.getByRole('region', { name: /REPUBLIC OF LIBERIA/ });
  await expect(group.locator('[data-finding=Q005]')).toHaveText(/This title is in all capitals\./);
});

test('Check my bibliography and an export each run the checks again; a check that dies says so and can be tried again', async ({
  page,
}) => {
  // Counts the checks worker's requests, and fails the next ones on demand as a worker that died would.
  await page.addInitScript(() => {
    const w = window as unknown as { __checks: { posts: number; fail: boolean } };
    w.__checks = { posts: 0, fail: false };
    const Native = window.Worker;
    window.Worker = class extends Native {
      checks: boolean;
      constructor(url: string | URL, opts?: WorkerOptions) {
        super(url, opts);
        this.checks = String(url).includes('checks');
      }
      postMessage(m: unknown, ...rest: [StructuredSerializeOptions?]) {
        if (this.checks && (m as { snapshot?: unknown })?.snapshot) {
          w.__checks.posts++;
          if (w.__checks.fail) {
            setTimeout(() => this.onerror?.(new ErrorEvent('error')));
            return;
          }
        }
        super.postMessage(m, ...rest);
      }
    };
  });
  await bibliography(page, NEVER);
  const aside = page.getByRole('complementary');
  const posts = () => page.evaluate(() => (window as unknown as { __checks: { posts: number } }).__checks.posts);
  await expect(page.locator('[data-entry]')).toHaveCount(1);
  await page.waitForTimeout(500);
  const before = await posts();
  await aside.getByRole('button', { name: 'Check my bibliography' }).click();
  await expect(aside.getByText('1 suggestion')).toBeVisible();
  expect(await posts()).toBeGreaterThan(before);

  const afterAsk = await posts();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByRole('menuitem', { name: /web page/i }).click();
  await download;
  await expect.poll(posts).toBeGreaterThan(afterAsk);

  await page.evaluate(() => {
    (window as unknown as { __checks: { fail: boolean } }).__checks.fail = true;
  });
  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByRole('menuitem', { name: /plain text/i }).click();
  await expect(aside.getByText('The check didn’t finish, so suggestions may be missing.')).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { __checks: { fail: boolean } }).__checks.fail = false;
  });
  await aside.getByRole('button', { name: 'Try again' }).click();
  await expect(aside.getByText('1 suggestion')).toBeVisible();
});
