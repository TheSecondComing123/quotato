import { expect, type Page, test } from '@playwright/test';
import { addByHand, addQuote, openSource, rows, select } from './sources';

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
