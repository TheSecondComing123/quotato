import { expect, type Page, test } from '@playwright/test';
import { META, replay, replayMeta } from './replay';
import { addByPaste, panel } from './sources';

// V2 (v1-plan.md): a pasted web address is read through /meta, in Quick cite and Add source; offline it
// waits and fills in later; with /meta down the app still works and the address opens the manual form.
// Runs in all three engines.

const NPR =
  'https://www.npr.org/2017/04/19/524618639/from-f-bomb-to-photobomb-how-the-dictionary-keeps-up-with-english';
const LOC = 'https://www.loc.gov/item/96521350';

const box = (page: Page) => page.getByLabel('Paste a DOI, ISBN or web address');
const cards = (page: Page) => page.locator('li[data-source]');
const cited = (page: Page) => cards(page).locator('[data-mode=entry] .citation');

async function start(page: Page) {
  await page.goto('/');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
}

async function paste(page: Page, value: string) {
  await box(page).fill(value);
  await box(page).press('Enter');
}

test('a web address pasted in Quick cite fills in from the page', async ({ page, context }) => {
  await replayMeta(context);
  await start(page);
  const sent = page.waitForRequest(META);
  await paste(page, `${NPR}#comments`);
  expect((await sent).postData()).toBe(NPR);
  await expect(cited(page)).toContainText('The Dictionary Keeps Up');
  await expect(cards(page)).toContainText('read from the page');
  // The same address again opens the one already there.
  await paste(page, NPR);
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText('You already have this one');
});

test('a web address added on Sources fills in, and one with nothing found offers the form', async ({
  page,
  context,
}) => {
  await replayMeta(context);
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.locator('dialog[open]').getByLabel('Project title').fill('Words');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Words');
  await page.getByRole('link', { name: /^Sources/ }).click();
  await addByPaste(page, NPR);
  await expect(panel(page)).toContainText('The Dictionary Keeps Up');
  await addByPaste(page, LOC);
  await expect(panel(page)).toContainText('We couldn’t find this one');
  await panel(page).getByRole('button', { name: 'Fill in by hand' }).click();
  await expect(page.locator('form.source-form').getByLabel('URL')).toHaveValue(LOC);
});

test('a web address pasted offline fills in once the app is opened again online', async ({ page, context }) => {
  await replayMeta(context);
  await start(page);
  await context.setOffline(true);
  await paste(page, NPR);
  await expect(cards(page)).toContainText('You’re offline. We’ll fill this in when you’re back.');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.close();
  await context.setOffline(false);
  const again = await context.newPage();
  await start(again);
  await expect(cited(again)).toContainText('The Dictionary Keeps Up');
});

test('with /meta down the app works, and a web address opens the manual form', async ({ page, context }) => {
  await replay(context);
  await replayMeta(context, { down: () => true });
  await start(page);
  await paste(page, NPR);
  const card = cards(page).first();
  await expect(card).toContainText('We couldn’t find this one');
  await card.getByRole('button', { name: 'Fill in by hand' }).click();
  await expect(page.locator('form.source-form').getByLabel('URL')).toHaveValue(NPR);
  await page.keyboard.press('Escape');
  await paste(page, '10.1353/cj.2011.0009');
  await expect(cited(page).first()).toContainText('Frost, Jennifer.');
});
