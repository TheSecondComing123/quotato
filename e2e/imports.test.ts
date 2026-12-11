import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { openSource, titles } from './sources';

// V3 (v1-plan.md): a pasted Works Cited goes to a review queue that keeps each entry's text, and a
// CSL-JSON file imports, opening what's already there instead of adding it twice. Runs in all three engines.

const fixture = (f: string) =>
  JSON.parse(readFileSync(new URL(`../packages/fixtures/imports/${f}`, import.meta.url), 'utf8'));
const mla = fixture('paste-mla9.json') as { html: string; text: string; entries: unknown[] };
const zoterobib = fixture('zoterobib.json') as { cases: { id: string; expected: { fields: object } }[] };
const projectUrl = '/p/sources/?id=01936d2a-0000-7000-8000-0000000000a1';

test('a pasted Works Cited opens a review queue, and the ticked entries are added', async ({ page, browserName }) => {
  test.skip(browserName === 'firefox', 'Firefox gives a paste event made by the page an empty clipboard');
  await page.goto(projectUrl);
  await page.getByRole('button', { name: 'Add source' }).click();
  await page
    .getByRole('dialog')
    .getByLabel('Paste a DOI, ISBN or web address')
    .evaluate((box, { html, text }) => {
      const data = new DataTransfer();
      data.setData('text/plain', text);
      data.setData('text/html', html);
      box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, mla);
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading', { name: 'Check your list' })).toBeVisible();
  const items = sheet.locator('.review li');
  await expect(items).toHaveCount(mla.entries.length);
  await expect(items.nth(1)).toContainText('Ball, Lucille. Love, Lucy. Berkley, 1996.');
  await expect(items.nth(1)).toContainText('We read: Love, Lucy · Ball, Lucille · Book · 1996');
  await items.nth(0).getByRole('checkbox').uncheck();
  await sheet.getByRole('button', { name: `Add ${mla.entries.length - 1} sources` }).click();
  await expect(titles(page)).toHaveCount(mla.entries.length - 1);
  await expect(titles(page).filter({ hasText: 'Asteroid City' })).toHaveCount(0);
  await expect(page.getByText(`Added ${mla.entries.length - 1} sources.`)).toBeVisible();
  const ball = await openSource(page, 'Love, Lucy');
  await expect(ball.locator('[data-mode=entry] .citation')).toHaveText('Ball, Lucille. Love, Lucy. Berkley, 1996.');
});

test('one entry typed into the box opens the queue too, keeping what was typed', async ({ page }) => {
  await page.goto(projectUrl);
  await page.getByRole('button', { name: 'Add source' }).click();
  const box = page.getByRole('dialog').getByLabel('Paste a DOI, ISBN or web address');
  await box.fill('Kershaw, Alex. The Bedford Boys. Da Capo Press, 2003.');
  await box.press('Enter');
  const item = page.getByRole('dialog').locator('.review li');
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('Kershaw, Alex. The Bedford Boys. Da Capo Press, 2003.');
  await page.getByRole('dialog').getByRole('button', { name: 'Add 1 source' }).click();
  await expect(titles(page)).toHaveCount(1);
});

test('a written citation holding a DOI opens the queue with its text, not a lookup', async ({ page }) => {
  await page.goto(projectUrl);
  await page.getByRole('button', { name: 'Add source' }).click();
  const box = page.getByRole('dialog').getByLabel('Paste a DOI, ISBN or web address');
  const entry =
    'Ballek, Barry J. “When the Ends Justify the Means.” Presidential Studies Quarterly 22, no. 4 (1992): 679–96. https://doi.org/10.2307/27551031.';
  await box.fill(entry);
  await box.press('Enter');
  const item = page.getByRole('dialog').locator('.review li');
  await expect(item).toHaveCount(1);
  await expect(item).toContainText(entry);
  await page.getByRole('dialog').getByRole('button', { name: 'Add 1 source' }).click();
  const ballek = await openSource(page, 'When the Ends');
  await expect(ballek.locator('[data-mode=entry] .citation')).toContainText(
    'Presidential Studies Quarterly, vol. 22, no. 4, 1992, pp. 679–96',
  );
});

test('a CSL-JSON file imports, and the same file again adds nothing', async ({ page }) => {
  const TYPES: Record<string, string> = {
    'zoterobib-kirk': 'book',
    'zoterobib-burns': 'chapter',
    'zoterobib-wiesel': 'book',
  };
  const file = {
    name: 'zotero.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify(zoterobib.cases.map((c) => ({ type: TYPES[c.id] ?? 'article-journal', ...c.expected.fields }))),
    ),
  };
  await page.goto(projectUrl);
  await page.getByRole('button', { name: 'Add source' }).click();
  await page.getByRole('dialog').getByLabel('Import a file').setInputFiles(file);
  await expect(titles(page)).toHaveCount(6);
  await expect(page.getByText('Added 6 sources.')).toBeVisible();
  await page.getByRole('button', { name: 'Add source' }).click();
  await page.getByRole('dialog').getByLabel('Import a file').setInputFiles(file);
  await expect(page.getByText('Added 0 sources. You already had 6.')).toBeVisible();
  await expect(titles(page)).toHaveCount(6);
  // Zotero's RIS and BibTeX exports of the same six are the same sources.
  for (const name of ['zoterobib.ris', 'zoterobib.bib']) {
    await page.getByRole('button', { name: 'Add source' }).click();
    await page.getByRole('dialog').getByLabel('Import a file').setInputFiles(`packages/fixtures/imports/${name}`);
    await expect(page.getByText('Added 0 sources. You already had 6.')).toBeVisible();
    await expect(titles(page)).toHaveCount(6);
  }
  await page.getByRole('button', { name: 'Add source' }).click();
  await page
    .getByRole('dialog')
    .getByLabel('Import a file')
    .setInputFiles({ name: 'a.ris', mimeType: 'text/plain', buffer: Buffer.from('TY  - JOUR\nER  - \n') });
  await expect(page.getByRole('dialog').getByText('That file didn’t import.')).toBeVisible();
});
