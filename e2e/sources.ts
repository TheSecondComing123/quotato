import { expect, type Locator, type Page } from '@playwright/test';

// The project Sources screen: a list of rows, the selected one's details in a side panel, and sheets that
// add a source, edit it or add a quote.

export const panel = (page: Page) => page.locator('aside[data-source]');
export const rows = (page: Page) => page.locator('li[data-source]');
export const titles = (page: Page) => page.locator('li[data-source] .q-source__title');
export const row = (page: Page, title: string) =>
  rows(page).filter({ has: page.locator('.q-source__title', { hasText: title }) });

// Selects a row and returns its panel, checked to be that source's.
export async function select(page: Page, r: Locator) {
  await r.locator('.q-source__select').click();
  const p = page.locator(`aside[data-source="${await r.getAttribute('data-source')}"]`);
  await expect(p).toBeVisible();
  return p;
}

export const openSource = (page: Page, title: string) => select(page, row(page, title));

// Opens the hand-entry form; the caller fills it and clicks Save source.
export async function addByHand(page: Page) {
  await page.getByRole('button', { name: 'Add source' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Fill in by hand' }).click();
  return page.locator('form.source-form');
}

export async function addByPaste(page: Page, value: string) {
  await page.getByRole('button', { name: 'Add source' }).click();
  const field = page.getByRole('dialog').getByLabel('Paste a DOI, ISBN or web address');
  await field.fill(value);
  await field.press('Enter');
}

// A typed note on the selected source (R8).
export async function addQuote(page: Page, quote: string, pageNo?: string) {
  await panel(page).getByRole('button', { name: 'Add a quote' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Quote', { exact: true }).fill(quote);
  if (pageNo) await sheet.getByLabel('Page of the quote').fill(pageNo);
  await sheet.getByRole('button', { name: 'Add note' }).click();
  await expect(sheet).toBeHidden();
}

export async function attach(page: Page, pdf: Parameters<Locator['setInputFiles']>[0]) {
  const input = panel(page).getByLabel('Attach a PDF');
  await input.setInputFiles(pdf);
  await expect(input).toHaveValue('');
}

export const setStyle = (page: Page, name: 'MLA 9' | 'Chicago 17 notes') =>
  page.getByRole('group', { name: 'Style' }).getByRole('button', { name }).click();

// The sidebar badge opens a popover with Back up now.
export async function backUp(page: Page) {
  await page.locator('button[data-badge]').click();
  await page.getByRole('dialog', { name: 'Backup' }).getByRole('button', { name: 'Back up now' }).click();
}
