import { readFileSync } from 'node:fs';
import { type Browser, expect, type Page, test } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import {
  coverage,
  frameOf,
  matchesQuote,
  openInReader,
  readerReady,
  saved,
  saveSelection,
  selectQuote,
} from './anchor';
import { addByHand, addQuote, attach, backUp, openSource, panel, rows, select, titles } from './sources';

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
  await select(page, rows(page).first());
  await page.getByRole('button', { name: 'Edit details' }).click();
  await page.locator('form.source-form').getByLabel('Title').fill('A source, edited');
  await page.getByRole('button', { name: 'Save source' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).first().click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const deleted = made.shift();

  const [download] = await Promise.all([page.waitForEvent('download'), backUp(page)]);
  expect(download.suggestedFilename()).toBe('Reading.quotato');
  const file = await download.path();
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

  await select(b, rows(b).first());
  await panel(b).getByRole('link', { name: 'Read', exact: true }).click();
  expect(await readerReady(b)).toEqual({ pages: 6 }); // stored page text matched, so notes are on
  for (const n of made) {
    const c = await coverage(frameOf(b), n.page, n.quote, n.id);
    expect(c.cover, n.quote).toBeGreaterThanOrEqual(0.9);
    expect(c.excess, n.quote).toBeLessThanOrEqual(0.1);
  }

  // The same file again, where the project now exists: the project offers merge or Open as a copy, under a new id.
  await b.goto('/');
  await openFile(b, file);
  const sheet = b.getByRole('dialog', { name: 'A backup of this project' });
  await expect(sheet).toContainText('This backup is of “Reading”, which is already here.');
  const url = b.url();
  await sheet.getByRole('button', { name: 'Open as a copy' }).click();
  await expect(b).not.toHaveURL(url);
  await b.goto('/');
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
  const [download] = await Promise.all([page.waitForEvent('download'), backUp(page)]);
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

// VD8: the content stream interleaves the columns line by line (L1 R1 L2 R2 ...); see packages/fixtures/README.md.
const TWO_COLUMNS = 'packages/fixtures/pdfs/two-columns-interleaved.pdf';
const ACROSS = [
  'who follow one river for a term',
  'learn to read a landscape like a page.',
  'The same habit helps with any source. A',
  'letter, a census sheet',
];

// Every line of the passage is highlighted, and nothing outside it.
async function redrawn(page: Page, id: string) {
  const frame = frameOf(page);
  const words: { left: number; top: number; right: number; bottom: number }[] = [];
  for (const line of ACROSS) {
    expect((await coverage(frame, 1, line, id)).cover, line).toBeGreaterThanOrEqual(0.9);
    words.push(
      ...(await frame.evaluate(() =>
        [...(window as unknown as { harnessRange: Range }).harnessRange.getClientRects()].map((r) => r.toJSON()),
      )),
    );
  }
  const marks = await frame.evaluate(
    (id) => [...document.querySelectorAll(`.hl[data-note="${id}"]`)].map((e) => e.getBoundingClientRect().toJSON()),
    id,
  );
  expect(marks.length).toBeGreaterThan(0);
  // The painted area outside the passage's words: one 1 px grid over the marks' union, each point counted
  // once (marks can overlap), with a 1 px allowance at word edges.
  const within = (rs: typeof words, x: number, y: number, pad: number) =>
    rs.some((w) => x >= w.left - pad && x <= w.right + pad && y >= w.top - pad && y <= w.bottom + pad);
  let painted = 0;
  let outside = 0;
  const [left, top] = [Math.min(...marks.map((m) => m.left)), Math.min(...marks.map((m) => m.top))];
  const [right, bottom] = [Math.max(...marks.map((m) => m.right)), Math.max(...marks.map((m) => m.bottom))];
  for (let x = left + 0.5; x < right; x++)
    for (let y = top + 0.5; y < bottom; y++) {
      if (!within(marks, x, y, 0)) continue;
      painted++;
      if (!within(words, x, y, 1)) outside++;
    }
  expect(outside / painted).toBeLessThanOrEqual(0.02);
}

test('a drag across a column break the content order interleaves takes the passage in reading order, and redraws over it after reload and restore', async ({
  page,
  browser,
}) => {
  expect(await openInReader(page, TWO_COLUMNS)).toEqual({ pages: 1 });
  const frame = frameOf(page);
  await frame.waitForSelector('.textLayer span[role="presentation"]');
  // A point in the reader as page coordinates: the start of `word` inside the line that holds it.
  const box = await page.locator('iframe.reader-frame').boundingBox();
  const at = async (line: string, word: string, end = false) => {
    const p = await frame.evaluate(
      ({ line, word, end }) => {
        const span = [...document.querySelectorAll('.textLayer span')].find((s) => s.textContent === line);
        const text = span?.firstChild as Text;
        const r = document.createRange();
        const i = line.indexOf(word) + (end ? word.length : 0);
        r.setStart(text, end ? i - 1 : i);
        r.setEnd(text, end ? i : i + 1);
        const b = r.getBoundingClientRect();
        return { x: end ? b.right + 1 : b.left + 0.5, y: b.top + b.height / 2 };
      },
      { line, word, end },
    );
    return { x: (box?.x ?? 0) + p.x, y: (box?.y ?? 0) + p.y };
  };
  const from = await at('Students who follow one river for a term', 'who');
  const to = await at('letter, a census sheet or a speech has a', 'sheet', true);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
  // The selection sent after the mouse comes up, not one from mid-drag.
  await expect(page.getByRole('menu', { name: 'Save the selected text' })).toBeVisible();
  const note = await saveSelection(page);
  expect(matchesQuote(note.quote, ACROSS.join(' ')), note.quote).toBe(true);

  await saved(page);
  await page.reload();
  expect(await readerReady(page)).toEqual({ pages: 1 });
  await redrawn(page, note.id);

  await page.getByRole('link', { name: /^Sources/ }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), backUp(page)]);
  const fresh = await browser.newContext();
  const b = await fresh.newPage();
  await b.goto('/');
  await openFile(b, await download.path());
  await expect(b.getByText('Restored “Reading”.')).toBeVisible();
  await b.getByRole('link', { name: 'Reading' }).click();
  await b.getByRole('link', { name: /^Sources/ }).click();
  await select(b, rows(b).first());
  await panel(b).getByRole('link', { name: 'Read', exact: true }).click();
  expect(await readerReady(b)).toEqual({ pages: 1 });
  await redrawn(b, note.id);
  await fresh.close();
});

// V8 step 7: two browsers with the same project, edited apart. A backup from the other one merges in.
async function diverged(page: Page, browser: Browser) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Merge');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const projectUrl = page.url();
  await page.getByRole('link', { name: /^Sources/ }).click();
  const form = await addByHand(page);
  await form.getByLabel('Title').fill('Base');
  await form.getByRole('button', { name: 'Save source' }).click();
  await addQuote(page, 'A quote the other browser deletes');
  const [first] = await Promise.all([page.waitForEvent('download'), backUp(page)]);

  const other = await browser.newContext();
  const b = await other.newPage();
  await b.goto('/');
  await openFile(b, (await first.path()) as string);
  await b.getByRole('link', { name: 'Merge' }).click();
  await b.getByRole('link', { name: /^Sources/ }).click();
  await openSource(b, 'Base');
  await panel(b).getByRole('button', { name: 'Delete', exact: true }).click();
  const added = await addByHand(b);
  await added.getByLabel('Title').fill('From the other browser');
  await added.getByRole('button', { name: 'Save source' }).click();
  await attach(b, `packages/fixtures/pdfs/${JOULE}`);
  await expect(b.getByText('Saved', { exact: true })).toBeVisible();
  await b.keyboard.press('Escape');
  const [second] = await Promise.all([b.waitForEvent('download'), backUp(b)]);
  const file = test.info().outputPath('other.quotato');
  await second.saveAs(file); // the download goes with its context
  await other.close();

  const form2 = await addByHand(page);
  await form2.getByLabel('Title').fill('Here only');
  await form2.getByRole('button', { name: 'Save source' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  return { file, projectUrl };
}

const sourceTitles = async (page: Page) => (await titles(page).allTextContents()).sort();

test('a backup of a project that is here merges in after a preview and a backup of the project as it was', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { file, projectUrl } = await diverged(page, browser);
  await page.goto('/');
  await openFile(page, file);
  await expect(page).toHaveURL(projectUrl);
  const sheet = page.getByRole('dialog', { name: 'A backup of this project' });
  await sheet.getByRole('button', { name: 'Merge into this project' }).click();
  await expect(sheet.getByRole('region', { name: 'Merging adds' }).getByRole('listitem')).toHaveText([
    'From the other browser',
    JOULE,
  ]);
  await expect(sheet.getByRole('region', { name: 'Merging adds' }).getByRole('heading', { level: 4 })).toHaveText([
    'Sources 1',
    'Files 1',
  ]);
  await expect(
    sheet.getByRole('region', { name: 'It removes what the backup deleted' }).getByRole('listitem'),
  ).toHaveText(['1 note']);
  await expect(sheet).toContainText('First, the project as it is now downloads as Merge before merge.quotato.');
  const [safety] = await Promise.all([
    page.waitForEvent('download'),
    sheet.getByRole('button', { name: 'Merge', exact: true }).click(),
  ]);
  expect(safety.suggestedFilename()).toBe('Merge before merge.quotato');
  await expect(sheet).toContainText(
    'Merged. The project from before the merge is in your downloads as Merge before merge.quotato.',
  );
  await sheet.getByRole('button', { name: 'Close', exact: true }).last().click();

  await page.reload();
  await page.getByRole('link', { name: /^Sources/ }).click();
  await expect(titles(page)).toHaveCount(3);
  expect(await sourceTitles(page)).toEqual(['Base', 'From the other browser', 'Here only']);
  await openSource(page, 'Base');
  await expect(panel(page).getByText('A quote the other browser deletes')).toHaveCount(0);
  await openSource(page, 'From the other browser');
  await expect(panel(page).getByRole('link', { name: 'Read', exact: true })).toBeVisible();
});

test('a merge whose file or doc write fails leaves records, files and page text as they were', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { file } = await diverged(page, browser);
  // Keys, not databases: looking for the files the project lacks opens the (empty) file store.
  const before = { titles: await sourceTitles(page), keys: (await stored(page)).keys };
  for (const store of ['blobs', 'updates']) {
    await page.goto('/');
    await openFile(page, file);
    const sheet = page.getByRole('dialog', { name: 'A backup of this project' });
    await sheet.getByRole('button', { name: 'Merge into this project' }).click();
    await expect(sheet.getByRole('button', { name: 'Merge', exact: true })).toBeVisible();
    // The backup's PDF is staged in `blobs`; the merge commits as a row in `updates`.
    await page.evaluate((store) => {
      const write = store === 'blobs' ? 'put' : 'add';
      const proto = IDBObjectStore.prototype as unknown as Record<string, (...a: unknown[]) => IDBRequest>;
      const real = proto[write] as (...a: unknown[]) => IDBRequest;
      proto[write] = function (this: IDBObjectStore, ...a: unknown[]) {
        if (this.name === store) throw new DOMException('refused', 'UnknownError');
        return real.apply(this, a);
      };
    }, store);
    await Promise.all([
      page.waitForEvent('download'),
      sheet.getByRole('button', { name: 'Merge', exact: true }).click(),
    ]);
    await expect(sheet.getByRole('alert')).toContainText('That didn’t work (F015)');
    await page.reload();
    await page.getByRole('link', { name: /^Sources/ }).click();
    await expect(titles(page)).toHaveCount(2);
    expect({ titles: await sourceTitles(page), keys: (await stored(page)).keys }, store).toEqual(before);
  }
});

test('a merge whose edit count fails after it commits keeps the merge and its files', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { file } = await diverged(page, browser);
  await page.goto('/');
  await openFile(page, file);
  const sheet = page.getByRole('dialog', { name: 'A backup of this project' });
  await sheet.getByRole('button', { name: 'Merge into this project' }).click();
  await expect(sheet.getByRole('button', { name: 'Merge', exact: true })).toBeVisible();
  // Not a full disk, which is handled: anything else the backup record's write might throw.
  await page.evaluate(() => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, k: string, v: string) {
      if (k.startsWith('quotato:backup:')) throw new TypeError('refused');
      return real.call(this, k, v);
    };
  });
  await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: 'Merge', exact: true }).click()]);
  await expect(sheet).toContainText('Merged.');
  await page.reload();
  await page.getByRole('link', { name: /^Sources/ }).click();
  await expect(titles(page)).toHaveCount(3);
  expect(await sourceTitles(page)).toEqual(['Base', 'From the other browser', 'Here only']);
  await openSource(page, 'From the other browser');
  await panel(page).getByRole('link', { name: 'Read', exact: true }).click();
  await expect(page.locator('iframe.reader-frame')).toBeVisible();
  expect(await readerReady(page)).toMatchObject({ pages: expect.any(Number) });
});

test('a backup opened in a tab that only reads the project opens as a copy there', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const { file, projectUrl } = await diverged(page, browser);
  const b = await page.context().newPage();
  await b.goto('/');
  await openFile(b, file);
  await expect(b).toHaveURL(projectUrl);
  const sheet = b.getByRole('dialog', { name: 'A backup of this project' });
  await expect(sheet).toContainText('This project is open in another tab, so merge there.');
  await expect(sheet.getByRole('button', { name: 'Merge into this project' })).toBeDisabled();
  await sheet.getByRole('button', { name: 'Open as a copy' }).click();
  await expect(b).not.toHaveURL(projectUrl);
  await expect(b.getByText('Restored “Merge”.')).toBeVisible();
});

test('a backup of a project this browser can’t read still opens as a copy', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Unreadable');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const id = new URL(page.url()).searchParams.get('id');
  await page.getByRole('link', { name: /^Sources/ }).click();
  const form = await addByHand(page);
  await form.getByLabel('Title').fill('Kept');
  await form.getByRole('button', { name: 'Save source' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), backUp(page)]);
  const file = test.info().outputPath('unreadable.quotato');
  await download.saveAs(file);
  await page.goto('/');
  await page.evaluate((id) => {
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name: string, version?: number) => {
      if (name === `quotato:${id}`) throw new DOMException('refused', 'UnknownError');
      return open(name, version);
    };
  }, id);
  await openFile(page, file);
  const sheet = page.getByRole('dialog', { name: 'A backup of this project' });
  await expect(sheet).toContainText('This project can’t be read here, so the backup can only open as a copy.');
  await expect(sheet.getByRole('button', { name: 'Merge into this project' })).toBeDisabled();
  await sheet.getByRole('button', { name: 'Open as a copy' }).click();
  await expect(page.getByText('Restored “Unreadable”.')).toBeVisible();
  await page.getByRole('link', { name: /^Sources/ }).click();
  await expect(titles(page)).toHaveText(['Kept']);
});
