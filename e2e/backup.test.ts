import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { coverage, frameOf, openInReader, readerReady, saved, saveSelection, selectQuote } from './anchor';
import { addByHand, attach, panel, titles } from './sources';

type Passage = { pdf: string; page: number; quote: string };
const { passages } = JSON.parse(readFileSync('packages/fixtures/passages.json', 'utf8')) as { passages: Passage[] };
const JOULE = 'arxiv-2410.24217-joule-expansion-quantum-gas.pdf';
const chosen = passages.filter((p) => p.pdf === JOULE).slice(0, 6);

const summary = (page: Page) =>
  page.evaluate(() => (window as unknown as { quotato: { summary(): Promise<unknown> } }).quotato.summary());

async function openFile(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Open a backup' }).click(),
  ]);
  await chooser.setFiles(file);
}

// H4 and the M5 exit: back up, restore in a browser with no data at all, and get the same project back.
test('a backup restores exactly in an empty browser, highlights over the same words', async ({ page, browser }) => {
  test.setTimeout(240_000);
  expect(await openInReader(page, `packages/fixtures/pdfs/${JOULE}`)).toEqual({ pages: 6 });
  const made: { id: string; page: number; quote: string }[] = [];
  for (const p of chosen) {
    expect(await selectQuote(frameOf(page), p.page, p.quote)).toBe(true);
    made.push({ ...(await saveSelection(page)), page: p.page, quote: p.quote });
  }
  await saved(page);

  // An edited field and a deleted note, through the UI.
  const projectUrl = `/p/sources/?id=${new URL(page.url()).searchParams.get('id')}`;
  await page.goto(projectUrl);
  await page.getByRole('button', { name: 'Edit details' }).click();
  await page.locator('form.source-form').getByLabel('Title').fill('A source, edited');
  await page.getByRole('button', { name: 'Save source' }).click();
  await page.getByRole('button', { name: 'Delete' }).first().click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const deleted = made.shift();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Back up' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('Reading.quotato');
  const file = await download.path();
  await expect(page.locator('[data-badge="backed-up"]')).toBeVisible();
  const before = await summary(page);

  const fresh = await browser.newContext();
  const b = await fresh.newPage();
  await b.goto('/');
  await expect(b.getByText('No projects yet.')).toBeVisible();
  await openFile(b, file);
  await expect(b.getByText('Restored “Reading”.')).toBeVisible();
  await b.getByRole('link', { name: 'Reading' }).click();
  await b.getByRole('link', { name: /^Sources/ }).click();
  await expect(b.getByText('Saved', { exact: true })).toBeVisible();
  expect(await summary(b)).toEqual(before);
  await expect(titles(b)).toHaveText(['A source, edited']);
  await expect(b.getByText(deleted?.quote.slice(0, 40) as string)).toHaveCount(0);

  await panel(b).getByRole('link', { name: 'Read', exact: true }).click();
  expect(await readerReady(b)).toEqual({ pages: 6 }); // stored page text matched, so notes are on
  for (const n of made) {
    const c = await coverage(frameOf(b), n.page, n.quote, n.id);
    expect(c.cover, n.quote).toBeGreaterThanOrEqual(0.9);
    expect(c.excess, n.quote).toBeLessThanOrEqual(0.1);
  }

  // The same file again, where the project now exists: Open as copy, under a new id.
  await b.goto('/');
  await openFile(b, file);
  await expect(b.getByText('“Reading” was already here, so the backup opened as a copy.')).toBeVisible();
  await expect(b.getByRole('link', { name: 'Reading' })).toHaveCount(2);
  await fresh.close();
});

// Every database, and every key in the file stores.
const stored = (page: Page) =>
  page.evaluate(async () => {
    const names = (await indexedDB.databases()).map((d) => d.name).sort();
    if (!names.includes('quotato-files')) return { names, keys: [] }; // opening it would create it
    const keys = await new Promise<string[]>((resolve) => {
      const r = indexedDB.open('quotato-files');
      r.onsuccess = () => {
        const db = r.result;
        const stores = [...db.objectStoreNames];
        if (!stores.length) return resolve([]);
        const tx = db.transaction(stores);
        const out: string[] = [];
        for (const s of stores)
          tx.objectStore(s).getAllKeys().onsuccess = (e) => {
            for (const k of (e.target as IDBRequest<IDBValidKey[]>).result) out.push(`${s}:${String(k)}`);
          };
        tx.oncomplete = () => resolve(out.sort());
      };
    });
    return { names, keys };
  });

test('a hostile backup is refused with its code and leaves nothing behind', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('No projects yet.')).toBeVisible();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible(); // Quick cite's database exists
  const before = await stored(page);
  const zip = zipSync({ 'manifest.json': strToU8('{}'), '../../evil.js': strToU8('alert(1)') });
  await openFile(page, { name: 'evil.quotato', mimeType: 'application/octet-stream', buffer: Buffer.from(zip) });
  await expect(page.getByText('That didn’t work (F008): it holds a file Quotato doesn’t expect.')).toBeVisible();
  await expect(page.getByText('No projects yet.')).toBeVisible();
  expect(await stored(page)).toEqual(before);
});

test('a file that isn’t a backup is refused as one', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('No projects yet.')).toBeVisible();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible(); // Quick cite's database exists
  const before = await stored(page);
  await openFile(page, `packages/fixtures/pdfs/${JOULE}`);
  await expect(page.getByText('That didn’t work (F001): this isn’t a Quotato backup.')).toBeVisible();
  expect(await stored(page)).toEqual(before);
});

// v1 plan I0.7: backups the PoC wrote keep restoring to the same project through every later format change.
for (const [style, title] of [
  ['mla-9', 'PoC backup MLA'],
  ['chicago-17-notes', 'PoC backup Chicago'],
]) {
  test(`a PoC-era ${style} backup restores exactly`, async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('No projects yet.')).toBeVisible();
    await openFile(page, `packages/fixtures/backups/${style}.quotato`);
    await expect(page.getByText(`Restored “${title}”.`)).toBeVisible();
    await page.getByRole('link', { name: title }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const frozen = JSON.parse(readFileSync(`packages/fixtures/backups/${style}.summary.json`, 'utf8'));
    expect(JSON.parse(JSON.stringify(await summary(page)))).toEqual(frozen);
  });
}

test('a restore whose database can’t be written rolls back and says so', async ({ page, browser }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Rollback');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: /^Sources/ }).click();
  const form = await addByHand(page);
  await form.getByLabel('Title').fill('A source');
  await form.getByRole('button', { name: 'Save source' }).click();
  await attach(page, `packages/fixtures/pdfs/${JOULE}`);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Back up' }).click(),
  ]);
  const file = await download.path();

  const fresh = await browser.newContext();
  const b = await fresh.newPage();
  await b.goto('/');
  await expect(b.getByText('No projects yet.')).toBeVisible();
  await expect(b.getByText('Saved', { exact: true })).toBeVisible(); // Quick cite's database exists
  const quick = await b.evaluate(() => `quotato:${localStorage.getItem('quotato:quick-cite')}`);
  // The project's database can't be created: its upgrade is aborted. The file store still works, so the
  // file goes in first and has to be taken out again.
  await b.evaluate(() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (this: IDBFactory, name: string, version?: number) {
      const r = open.call(this, name, version as number);
      if (name.startsWith('quotato:')) r.addEventListener('upgradeneeded', () => r.transaction?.abort());
      return r;
    };
  });
  await openFile(b, file);
  await expect(b.getByText(/That didn’t work \(F015\)/)).toBeVisible();
  await expect(b.getByRole('button', { name: 'Open a backup' })).toBeEnabled();
  await expect(b.getByText('No projects yet.')).toBeVisible();
  const after = await stored(b);
  expect(after.names.filter((n) => n?.startsWith('quotato:') && n !== quick)).toEqual([]);
  expect(after.keys).toEqual([]);
  await fresh.close();
});
