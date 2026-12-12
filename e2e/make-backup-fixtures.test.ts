import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { frameOf, readerReady, saved, saveSelection, selectQuote } from './anchor';
import { replay } from './replay';
import { addByHand, attach, openSource, panel, setStyle } from './sources';

// Makes the PoC-era backups in packages/fixtures/backups (v1 plan I0.7). Not a test: run it once on purpose with
// MAKE_FIXTURES=1, then re-freeze. Every later backup format change is tested against what it wrote.
test.skip(!process.env.MAKE_FIXTURES, 'writes frozen fixtures; set MAKE_FIXTURES=1');

const out = 'packages/fixtures/backups';
const JOULE = 'arxiv-2410.24217-joule-expansion-quantum-gas.pdf';
type Passage = { pdf: string; page: number; quote: string };
const { passages } = JSON.parse(readFileSync('packages/fixtures/passages.json', 'utf8')) as { passages: Passage[] };
const quotes = passages.filter((p) => p.pdf === JOULE).slice(0, 3);

const summary = (page: Page) =>
  page.evaluate(() => (window as unknown as { quotato: { summary(): Promise<unknown> } }).quotato.summary());

async function make(page: Page, name: string, style: 'mla-9' | 'chicago-17-notes') {
  await replay(page.context());
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill(name);
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: /^Sources/ }).click();
  // Home has a paste box too: wait for Sources before typing.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sources');
  // A looked-up source, a typed one, and a typed one with a PDF and notes.
  await page.getByLabel('Paste a DOI, ISBN or web address').fill('10.1353/cj.2011.0009');
  await page.getByLabel('Paste a DOI, ISBN or web address').press('Enter');
  await expect(page.getByText('Hollywood Gossip as Public Sphere').first()).toBeVisible();
  await setStyle(page, style === 'mla-9' ? 'MLA 9' : 'Chicago 17 notes');
  const form = await addByHand(page);
  await form.getByLabel('Kind', { exact: true }).selectOption('interview');
  await form.getByLabel('Person interviewed first name').fill('Matthew');
  await form.getByLabel('Person interviewed last name').fill('Johnson');
  await form.getByLabel('Kind of interview').selectOption('telephone interview');
  await form.getByLabel('Year').fill('2012');
  await form.getByRole('button', { name: 'Save source' }).click();
  await addByHand(page);
  await form.getByLabel('Title').fill('Joule expansion of a quantum gas');
  await form.getByRole('button', { name: 'Save source' }).click();
  await attach(page, `packages/fixtures/pdfs/${JOULE}`);

  const projectUrl = page.url();
  await panel(page).getByRole('link', { name: 'Read', exact: true }).click();
  expect(await readerReady(page)).toEqual({ pages: 6 });
  for (const q of quotes) {
    expect(await selectQuote(frameOf(page), q.page, q.quote)).toBe(true);
    await saveSelection(page);
  }
  await saved(page);

  // An edit and a delete, so the backup carries tombstones and a changed field.
  await page.goto(projectUrl);
  const joule = await openSource(page, 'Joule expansion');
  await joule.getByRole('button', { name: 'Edit details' }).click();
  await form.getByLabel('Title').fill('Joule expansion of a quantum gas, edited');
  await page.getByRole('button', { name: 'Save source' }).click();
  await joule.locator('li[data-note]').first().getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Back up' }).click(),
  ]);
  await expect(page.locator('[data-badge="backed-up"]')).toBeVisible();
  mkdirSync(out, { recursive: true });
  copyFileSync(await download.path(), `${out}/${style}.quotato`);
  writeFileSync(`${out}/${style}.summary.json`, `${JSON.stringify(await summary(page), null, 2)}\n`);
}

test('PoC-era backup, MLA 9', async ({ page }) => {
  test.setTimeout(120_000);
  await make(page, 'PoC backup MLA', 'mla-9');
});

test('PoC-era backup, Chicago 17', async ({ page }) => {
  test.setTimeout(120_000);
  await make(page, 'PoC backup Chicago', 'chicago-17-notes');
});
