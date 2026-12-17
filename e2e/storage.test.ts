import { closeSync, ftruncateSync, mkdtempSync, openSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { addByHand, backUp, openSource, rows, select, titles } from './sources';

type Hook = {
  session: {
    mode: string;
    doc: unknown;
    write(fn: (doc: unknown) => void): void;
  };
};

type AttachBlob = (session: unknown, sourceId: string | undefined, file: File) => Promise<{ sha256: string }>;

const projectUrl = '/p/sources/?id=01936d2a-0000-7000-8000-000000000001';

async function addSource(page: Page, title: string) {
  const form = await addByHand(page);
  await form.getByLabel('Title', { exact: true }).fill(title);
  await form.getByRole('button', { name: 'Save source' }).click();
  await expect(titles(page).filter({ hasText: title })).toBeVisible();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
}

// Rows in y-indexeddb's update log: any write by any tab adds one.
const updateRows = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const r = indexedDB.open('quotato:01936d2a-0000-7000-8000-000000000001');
        r.onsuccess = () => {
          const c = r.result.transaction('updates').objectStore('updates').count();
          c.onsuccess = () => {
            r.result.close();
            resolve(c.result);
          };
        };
      }),
  );

test('a source survives reload', async ({ page }) => {
  await page.goto(projectUrl);
  await addSource(page, 'The souls of Black folk');
  await page.reload();
  await expect(titles(page)).toHaveText(['The souls of Black folk']);
});

test('a blob and its reference survive reload', async ({ page }) => {
  await page.goto(projectUrl);
  await addSource(page, 'With a file');
  const sha = await page.evaluate(async () => {
    const q = (window as unknown as { quotato: Hook & { attachBlob: AttachBlob } }).quotato;
    const doc = q.session.doc as { getMap(n: string): Map<string, unknown> };
    const sourceId = [...doc.getMap('sources').keys()][0];
    const ref = await q.attachBlob(
      q.session,
      sourceId,
      new File(['%PDF-1.7 test'], 'a.pdf', { type: 'application/pdf' }),
    );
    return ref.sha256;
  });
  await page.reload();
  await expect(titles(page)).toHaveText(['With a file']);
  const stored = await page.evaluate(
    (key) =>
      new Promise<string | null>((resolve) => {
        const r = indexedDB.open('quotato-files');
        r.onsuccess = () => {
          const g = r.result.transaction('blobs').objectStore('blobs').get(key);
          g.onsuccess = () => resolve(g.result ? new TextDecoder().decode(g.result as ArrayBuffer) : null);
        };
      }),
    `01936d2a-0000-7000-8000-000000000001:${sha}`,
  );
  expect(stored).toBe('%PDF-1.7 test');
});

test('a second tab is read-only, never writes, and can take over mid-write without losing data', async ({
  context,
}) => {
  const a = await context.newPage();
  await a.goto(projectUrl);
  await addSource(a, 'First');

  const rowsBefore = await updateRows(a);
  const b = await context.newPage();
  await b.goto(projectUrl);
  await expect(b.getByRole('status')).toContainText('This project is open in another tab. Use it here?');
  await expect(titles(b)).toHaveText(['First']);
  await expect(b.getByRole('button', { name: 'Add source' })).toBeDisabled();
  await select(b, rows(b).first());
  await expect(
    b.getByRole('group', { name: 'Style' }).getByRole('button', { name: 'Chicago 17 notes' }),
  ).toBeDisabled();
  expect(await updateRows(a)).toBe(rowsBefore);

  // 300 edits, each its own IndexedDB transaction, then take over while they are still in flight.
  await a.evaluate(async () => {
    const { session } = (window as unknown as { quotato: Hook }).quotato;
    const doc = session.doc as {
      transact(f: () => void): void;
      getMap(n: string): { set(k: string, v: unknown): void };
    };
    for (let i = 0; i < 300; i++) doc.transact(() => doc.getMap('bulk').set(String(i), i));
  });
  // A draft open in the first tab survives the takeover, and can't be saved there any more.
  const draft = await addByHand(a);
  await draft.getByLabel('Title', { exact: true }).fill('Draft');
  await b.getByRole('button', { name: 'Use it here' }).click();
  await expect(draft.getByRole('button', { name: 'Save source' })).toBeDisabled();
  await expect(draft.getByLabel('Title', { exact: true })).toHaveValue('Draft');
  await expect(a.getByRole('dialog').getByText('open in another tab now')).toBeVisible();
  await expect(b.getByRole('button', { name: 'Add source' })).toBeEnabled();
  await expect(a.getByRole('status').filter({ hasText: 'Use it here?' })).toBeVisible();
  await expect(a.getByRole('button', { name: 'Add source' })).toBeDisabled();
  await addSource(b, 'Second');

  await b.reload();
  await expect(titles(b)).toHaveText(['First', 'Second']);
  const bulk = await b.evaluate(() => {
    const doc = (window as unknown as { quotato: Hook }).quotato.session.doc as {
      getMap(n: string): { size: number };
    };
    return doc.getMap('bulk').size;
  });
  expect(bulk).toBe(300);
});

test('a full disk shows a message', async ({ page }) => {
  await page.goto(projectUrl);
  await expect(page.getByRole('button', { name: 'Add source' })).toBeEnabled();
  await page.evaluate(() => {
    Promise.reject(new DOMException('full', 'QuotaExceededError'));
  });
  await expect(page.getByRole('alert')).toContainText('out of storage space');
});

test('a write the browser refuses shows Not saved, and Try again stores it and every change after', async ({
  page,
}) => {
  await page.goto(projectUrl);
  await addSource(page, 'Before');
  // The next IndexedDB add aborts its transaction, as a full disk does.
  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['add']>) {
      IDBObjectStore.prototype.add = add;
      const req = add.apply(this, args);
      this.transaction.abort();
      return req;
    };
  });
  let form = await addByHand(page);
  await form.getByLabel('Title', { exact: true }).fill('Refused');
  await form.getByRole('button', { name: 'Save source' }).click();
  const alert = page.getByRole('alert').filter({ hasText: 'Not saved' });
  await expect(alert).toBeVisible();
  await expect(page.getByText('Saved', { exact: true })).toHaveCount(0);

  // A later write goes through, but builds on the refused one, so the warning stays until Try again.
  form = await addByHand(page);
  await form.getByLabel('Title', { exact: true }).fill('After');
  await form.getByRole('button', { name: 'Save source' }).click();
  await expect(titles(page).filter({ hasText: 'After' })).toBeVisible();
  await expect(alert).toBeVisible();

  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(titles(page)).toHaveText(['Before', 'Refused', 'After']);
});

test('a file that would push the backup past 300 MB is refused, and the project still backs up', async ({ page }) => {
  // Sparse: the refusal reads only the file's size.
  const big = join(mkdtempSync(join(tmpdir(), 'quotato-')), 'big.pdf');
  const fd = openSync(big, 'w');
  ftruncateSync(fd, 300 * 2 ** 20);
  closeSync(fd);
  await page.goto(projectUrl);
  await addSource(page, 'Scans');
  const panel = await openSource(page, 'Scans');
  await panel.getByLabel('Attach a PDF').setInputFiles(big);
  await expect(panel.getByRole('alert')).toContainText('There isn’t room for this file in the project’s backup');
  await expect(panel.getByRole('alert')).toContainText('MB left');
  await panel
    .getByLabel('Attach a PDF')
    .setInputFiles({ name: 'small.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 small') });
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.getByText('small.pdf')).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), backUp(page)]);
  expect(download.suggestedFilename()).toMatch(/\.quotato$/);
});

test('files picked at once can’t take room only some of them have, and removing a file makes room', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const dir = mkdtempSync(join(tmpdir(), 'quotato-'));
  // 110 MB: under the largest value Chromium's IndexedDB stores, and three of them pass the 300 MB cap.
  const sized = (name: string) => {
    const path = join(dir, name);
    const fd = openSync(path, 'w');
    writeSync(fd, `%PDF ${name}`); // files are stored by hash, so each needs its own bytes
    ftruncateSync(fd, 110 * 2 ** 20);
    closeSync(fd);
    return path;
  };
  await page.goto(projectUrl);
  await addSource(page, 'Scans');
  const panel = await openSource(page, 'Scans');
  const input = panel.getByLabel('Attach a PDF');
  // Each pick lands while the first is still being stored.
  for (const name of ['one.pdf', 'two.pdf', 'three.pdf']) await input.setInputFiles(sized(name));
  await expect(panel.getByText('two.pdf')).toBeVisible({ timeout: 60_000 });
  await expect(panel.getByText('one.pdf')).toBeVisible();
  await expect(panel.getByRole('alert')).toContainText('There isn’t room for this file');
  await expect(panel.getByText('three.pdf')).toHaveCount(0);

  await panel.getByRole('button', { name: 'Remove one.pdf' }).click();
  await expect(panel.getByText('one.pdf')).toHaveCount(0);
  await input.setInputFiles(sized('four.pdf'));
  await expect(panel.getByText('four.pdf')).toBeVisible({ timeout: 60_000 });
  await expect(panel.getByRole('alert')).toHaveCount(0);
});
