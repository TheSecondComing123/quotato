import { expect, type Page, test } from '@playwright/test';

// M4 step 5: findings inline on Quick cite and the source list, with an icon and words; a fix and a
// dismissal (R11) persist and a dismissed finding returns when its source changes.

const saved = (page: Page) => expect(page.getByText('Saved', { exact: true })).toBeVisible();
const form = (page: Page) => page.locator('form.source-form');

async function addBook(page: Page, fields: { last: string; title: string; publisher?: string; year: string }) {
  await page.getByRole('button', { name: 'Add manually' }).click();
  await form(page).getByLabel('Author 1 last name').fill(fields.last);
  await form(page).getByLabel('Title').fill(fields.title);
  if (fields.publisher) await form(page).getByLabel('Publisher').fill(fields.publisher);
  await form(page).getByLabel('Year').fill(fields.year);
  await form(page).getByRole('button', { name: 'Save source' }).click();
}

test('Quick cite: fix Q003, dismiss Q001, and Q001 returns after an edit', async ({ page }) => {
  await page.goto('/cite/');
  await page.evaluate(() => localStorage.removeItem('quotato:quick-cite'));
  await page.goto('/cite/');
  await saved(page);

  await addBook(page, { last: 'Ishiguro', title: 'Never Let Me Go', publisher: 'JSTOR', year: '2005' });
  const li = page.locator('li[data-source]');
  const findings = li.locator('ul.findings > li');
  await expect(findings).toHaveCount(1);
  await expect(findings).toHaveText(/⚠︎\s*JSTOR is where you found it, not who published it\./);

  await findings.getByRole('button', { name: 'Move it to where you found it' }).click();
  await expect(findings).toHaveCount(1);
  await expect(findings).toHaveText(/Missing publisher\. It's usually on the title page\./);
  // MLA prints the second container only with a DOI or URL, so JSTOR leaves the citation and stays in `source`.
  await expect(li.locator('[data-mode=entry] .citation')).not.toContainText('JSTOR');
  type W = { quotato: { session: { doc: { getMap(n: string): { toJSON(): Record<string, { csl: object }> } } } } };
  const csl = await page.evaluate(
    () => Object.values((window as unknown as W).quotato.session.doc.getMap('sources').toJSON())[0]?.csl,
  );
  expect(csl).toMatchObject({ source: 'JSTOR' });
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
  await page.getByLabel('Project title').fill('Checks');
  await page.getByRole('button', { name: 'New project' }).click();
  await saved(page);
  await page.getByRole('link', { name: /^Sources/ }).click();

  const book = { last: 'Trouillot', title: 'Silencing the Past', publisher: 'Beacon Press', year: '1995' };
  await addBook(page, book);
  const first = page.locator('li[data-source]').first();
  await expect(first.locator('[data-mode=entry] .citation')).not.toBeEmpty();
  await expect(page.locator('ul.findings')).toHaveCount(0);

  await first.getByLabel('Quote', { exact: true }).fill('The ultimate mark of power may be its invisibility.');
  await first.getByRole('button', { name: 'Add note' }).click();
  const note = first.locator('li[data-note]');
  await expect(note.locator('[data-finding=Q002]')).toHaveText(/Add the page this quote is on\./);

  await addBook(page, book);
  const second = page.locator('li[data-source]').nth(1);
  await expect(second.locator('[data-finding=Q009]')).toHaveText(/You added this source twice\./);
  await expect(first.locator('[data-finding=Q009]')).toHaveCount(0);
});
