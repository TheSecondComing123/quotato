import { readFileSync } from 'node:fs';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { coverage, frameOf, matchesQuote, notes, readerReady, saved, saveSelection, selectQuote } from './anchor';
import { replay } from './replay';
import { addByHand, addByPaste, attach, backUp, openSource, panel, rows, select } from './sources';

// The PRD's done-when flow (plan M6 step 1), end to end in one test.

type Passage = { pdf: string; page: number; quote: string };
const { passages } = JSON.parse(readFileSync('packages/fixtures/passages.json', 'utf8')) as { passages: Passage[] };
const PDF = 'arxiv-2501.15884-galileo-satellite-navigation.pdf';
const chosen = passages.filter((p) => p.pdf === PDF);
const frost = (
  JSON.parse(readFileSync('packages/fixtures/golden/derived.json', 'utf8')).cases as {
    id: string;
    mla: { entry: string };
  }[]
).find((c) => c.id === 'rec-frost-journal');

// Nine more recorded lookups, none a duplicate of another (the Grossman DOI and ISBNs are one book).
const IDENTIFIERS = [
  '10.1177/0003122410368929',
  '10.1353/sor.2004.0067',
  '10.1353/gpq.2020.0020',
  '10.1353/gpq.2017.0046',
  '10.1002/9781119414261',
  '10.5149/9780807882917_burns.12',
  '10.5962/bhl.title.138593',
  '9780374500016',
  '10.48550/arXiv.2501.15884',
];

type W = { quotato: { lastCopy?: { html: string; text: string }; summary(): Promise<unknown> } };

async function setUp(context: BrowserContext, browserName: string) {
  await replay(context);
  // Firefox and WebKit write to the clipboard on a click without a permission (and refuse these names).
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
}

async function copied(page: Page, button: ReturnType<Page['locator']>) {
  await page.evaluate(() => {
    delete (window as unknown as W).quotato.lastCopy;
  });
  await button.click();
  await page.waitForFunction(() => (window as unknown as W).quotato.lastCopy);
  return page.evaluate(() => (window as unknown as W).quotato.lastCopy as { html: string; text: string });
}

async function paste(page: Page, value: string) {
  await page.getByLabel('Paste a DOI, ISBN or web address').fill(value);
  await page.getByLabel('Paste a DOI, ISBN or web address').press('Enter');
}

const galileo = (page: Page) => openSource(page, 'Galileo Galilei');

async function everyCitation(page: Page) {
  await expect(rows(page)).toHaveCount(11);
  for (const r of await rows(page).all())
    await expect((await select(page, r)).locator('[data-mode=entry] .q-cite')).not.toBeEmpty();
}

test('the done-when flow: cite, project, 20 highlights, copies, back up, restore in an empty browser', async ({
  page,
  context,
  browser,
  browserName,
}) => {
  test.setTimeout(600_000);
  await setUp(context, browserName);

  // 1. Paste a DOI, see the citation, copy it. Then a second, which offers to keep them together.
  await page.goto('/');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await paste(page, '10.1353/cj.2011.0009');
  const first = page.locator('li[data-source]');
  await expect(first.locator('[data-mode=entry] .citation')).not.toBeEmpty();
  expect((await copied(page, first.locator('[data-copy=entry]'))).html).toBe(frost?.mla.entry);
  await paste(page, IDENTIFIERS[0] as string);
  await expect(page.locator('li[data-source] [data-mode=entry] .citation')).toHaveCount(2);

  // 2. Save as a project, add eight more by DOI / ISBN and one interview by hand.
  await page.getByRole('button', { name: 'Save as a project' }).click();
  await page.getByLabel('Project title').fill('History Day');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('History Day');
  await page.getByRole('link', { name: /^Sources/ }).click();
  for (const [i, id] of IDENTIFIERS.slice(1).entries()) {
    await addByPaste(page, id);
    await expect(rows(page)).toHaveCount(i + 3);
  }
  const form = await addByHand(page);
  await form.getByLabel('Kind', { exact: true }).selectOption('interview');
  await form.getByLabel('Person interviewed first name').fill('Matthew');
  await form.getByLabel('Person interviewed last name').fill('Johnson');
  await form.getByLabel('Kind of interview').selectOption('telephone interview');
  await form.getByLabel('Year').fill('2012');
  await form.getByRole('button', { name: 'Save source' }).click();
  await everyCitation(page);
  const projectUrl = page.url();

  // 3. Attach the PDF and highlight 20 passages; each is a note with the verbatim quote and its page.
  await galileo(page);
  await attach(page, `packages/fixtures/pdfs/${PDF}`);
  await panel(page).getByRole('link', { name: 'Read', exact: true }).click();
  expect((await readerReady(page)).pages).toBeGreaterThan(0);
  const made: { id: string; page: number; quote: string }[] = [];
  for (const p of chosen) {
    expect(await selectQuote(frameOf(page), p.page, p.quote), p.quote).toBe(true);
    const n = await saveSelection(page);
    expect(n.page, p.quote).toBe(p.page);
    expect(matchesQuote(n.quote, p.quote), `captured ${n.quote}`).toBe(true);
    expect(n.locator, p.quote).toBe(String(p.page)); // no printed-page offset was set
    made.push({ id: n.id, page: p.page, quote: p.quote });
  }
  expect(made).toHaveLength(20);
  await saved(page);

  // 4. Copy three notes with their citations.
  await page.goto(projectUrl);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await galileo(page);
  await page.getByRole('button', { name: 'Show all 20 notes' }).click();
  const three = [made[0], made[9], made[19]].map((n) => n?.id as string);
  const copies = [];
  for (const id of three) copies.push(await copied(page, page.locator(`li[data-note="${id}"] button`).first()));

  // 5. Back up, and restore in a new, empty browser context through Open a backup.
  const [download] = await Promise.all([page.waitForEvent('download'), backUp(page)]);
  const file = await download.path();
  const before = await page.evaluate(() => (window as unknown as W).quotato.summary());

  const fresh = await browser.newContext();
  await setUp(fresh, browserName);
  const b = await fresh.newPage();
  await b.goto('/');
  await expect(b.getByText('No projects yet.')).toBeVisible();
  const [chooser] = await Promise.all([
    b.waitForEvent('filechooser'),
    b.getByRole('button', { name: 'Open a backup' }).click(),
  ]);
  await chooser.setFiles(file);
  await expect(b.getByText('Restored “History Day”.')).toBeVisible();
  await b.getByRole('link', { name: 'History Day' }).click();
  await b.getByRole('link', { name: /^Sources/ }).click();
  await expect(b.getByText('Saved', { exact: true })).toBeVisible();

  // 6. Everything is back; the three copies match byte for byte; highlights cover the same words.
  expect(await b.evaluate(() => (window as unknown as W).quotato.summary())).toEqual(before);
  await everyCitation(b);
  const restored = await galileo(b);
  await restored.getByRole('button', { name: 'Show all 20 notes' }).click();
  await expect(restored.locator('li[data-note]')).toHaveCount(20);
  await expect(restored.locator('ul.files li')).toHaveText([PDF]);
  for (const [i, id] of three.entries())
    expect(await copied(b, b.locator(`li[data-note="${id}"] button`).first())).toEqual(copies[i]);

  await restored.getByRole('link', { name: 'Read', exact: true }).click();
  expect((await readerReady(b)).pages).toBeGreaterThan(0);
  expect((await notes(b)).map((n) => n.id).sort()).toEqual(made.map((n) => n.id).sort());
  for (const n of made) {
    const c = await coverage(frameOf(b), n.page, n.quote, n.id);
    expect(c.cover, n.quote).toBeGreaterThanOrEqual(0.9);
    expect(c.excess, n.quote).toBeLessThanOrEqual(0.1);
  }
  await fresh.close();
});
