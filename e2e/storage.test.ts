import { closeSync, ftruncateSync, mkdtempSync, openSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { addByHand, backUp, openSource, titles } from './sources';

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

// V8 autosave to a file (lib/autosave). An OPFS file stands in for the picker's: the same createWritable, which
// commits only on close(). Its permission, a held write and a failed close are switched through __file.
function fileStub() {
  const f = {
    query: 'granted' as PermissionState,
    closeFails: false,
    holdNext: false,
    writes: 0,
    closes: 0,
    release: () => {},
  };
  Object.assign(window, { __file: f });
  const proto = FileSystemHandle.prototype as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
  const query = proto.queryPermission as (...a: unknown[]) => Promise<PermissionState>;
  proto.queryPermission = function (this: FileSystemHandle, ...a: unknown[]) {
    return f.query === 'granted' ? query.apply(this, a) : Promise.resolve(f.query);
  };
  proto.requestPermission = async () => {
    f.query = 'granted';
    return 'granted';
  };
  const create = FileSystemFileHandle.prototype.createWritable;
  FileSystemFileHandle.prototype.createWritable = async function (...a) {
    const w = await create.apply(this, a);
    f.writes++;
    if (f.holdNext) {
      f.holdNext = false;
      await new Promise<void>((r) => (f.release = r));
    }
    const close = w.close.bind(w);
    w.close = async () => {
      if (f.closeFails) throw new DOMException('refused', 'InvalidStateError');
      await close();
      f.closes++;
    };
    return w;
  };
  Object.assign(window, {
    showSaveFilePicker: async () =>
      (await navigator.storage.getDirectory()).getFileHandle('Autosave.quotato', { create: true }),
  });
}
type F = {
  __file: {
    query: PermissionState;
    closeFails: boolean;
    holdNext: boolean;
    writes: number;
    closes: number;
    release(): void;
  };
};
type S = {
  quotato: { session: { write(f: (doc: unknown) => void): void }; createSource(d: unknown, i: object): string };
};
const fileBytes = (page: Page) =>
  page.evaluate(async () => {
    const h = await (await navigator.storage.getDirectory()).getFileHandle('Autosave.quotato');
    return [...new Uint8Array(await (await h.getFile()).arrayBuffer())];
  });
const addSourceByHook = (page: Page, title: string) =>
  page.evaluate((title) => {
    const h = (window as unknown as S).quotato;
    h.session.write((doc) => h.createSource(doc, { csl: { type: 'book', title } }));
  }, title);
const writes = (page: Page) => page.evaluate(() => (window as unknown as F).__file.writes);
const setFile = (page: Page, v: Partial<F['__file']>) =>
  page.evaluate((v) => Object.assign((window as unknown as F).__file, v), v);

async function keepFile(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Autosave');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.locator('button[data-badge]').click();
  await page.getByRole('button', { name: 'Keep a file updated' }).click();
  await expect(pop(page)).toContainText('Kept up to date in Autosave.quotato.');
  await expect(page.locator('button[data-badge]')).toHaveAttribute('data-badge', 'backed-up');
}
const pop = (page: Page) => page.getByRole('dialog', { name: 'Backup' });

test('autosave keeps a file updated after 30 s idle, across a reload and a relaunch; an edit made mid-write waits for the next write', async ({
  browser,
  playwright,
}, info) => {
  const profile = info.outputPath('profile');
  const launch = async () => {
    const ctx = await playwright.chromium.launchPersistentContext(profile, {
      baseURL: 'http://localhost:4173',
      serviceWorkers: 'block',
    });
    await ctx.addInitScript(fileStub);
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    await page.clock.install();
    return { ctx, page };
  };
  let { ctx, page } = await launch();
  await keepFile(page);
  const url = page.url();

  await setFile(page, { holdNext: true });
  await addSourceByHook(page, 'First');
  await page.clock.fastForward(31_000);
  await expect.poll(() => writes(page)).toBe(2);
  await addSourceByHook(page, 'Second'); // after the snapshot: not in this write
  await setFile(page, {});
  await page.evaluate(() => (window as unknown as F).__file.release());
  await expect(pop(page)).toContainText('Changes go to Autosave.quotato once you pause for 30 seconds.');
  // The write waits for 30 s after the last edit, not the one before it.
  await page.clock.fastForward(20_000);
  await addSourceByHook(page, 'Third');
  await page.clock.fastForward(15_000);
  expect(await writes(page)).toBe(2);
  await page.clock.fastForward(16_000);
  await expect(pop(page)).toContainText('Kept up to date in Autosave.quotato.');
  expect(await writes(page)).toBe(3);

  await page.reload();
  await page.locator('button[data-badge]').click();
  await expect(pop(page)).toContainText('Kept up to date in Autosave.quotato.');
  await ctx.close();
  ({ ctx, page } = await launch());
  await page.goto(url);
  await expect(page.locator('button[data-badge]')).toHaveAttribute('data-badge', 'backed-up');
  await page.locator('button[data-badge]').click();
  await expect(pop(page)).toContainText('Kept up to date in Autosave.quotato.');

  // The file opens in an empty browser with both sources.
  const buffer = Buffer.from(await fileBytes(page));
  await ctx.close();
  const fresh = await browser.newContext();
  const b = await fresh.newPage();
  await b.goto('/');
  await b
    .locator('header input[type=file]')
    .setInputFiles({ name: 'Autosave.quotato', mimeType: 'application/octet-stream', buffer });
  await expect(b.getByRole('link', { name: /Autosave/ })).toContainText('3 sources');
  await fresh.close();
});

test('a revoked permission pauses autosave until Resume; a failed close keeps the last good file', async ({ page }) => {
  await page.addInitScript(fileStub);
  await page.clock.install();
  await keepFile(page);
  const badge = page.locator('button[data-badge]');

  // A download doesn't stand in for the file: left before its write, the file catches up on the next open.
  await addSourceByHook(page, 'Downloaded');
  await Promise.all([page.waitForEvent('download'), pop(page).getByRole('button', { name: 'Back up now' }).click()]);
  await page.reload();
  await expect.poll(() => writes(page)).toBe(1);

  await setFile(page, { query: 'prompt' });
  await addSourceByHook(page, 'Paused');
  await page.clock.fastForward(31_000);
  await expect(badge).toHaveText('Backup paused');
  // Start and Home say the same as the badge.
  const start = await page.context().newPage();
  await start.goto('/');
  await expect(start.getByRole('link', { name: /Autosave/ })).not.toContainText('Backed up');
  await start.close();
  await page.keyboard.press('Escape');
  await page.getByRole('navigation').getByRole('link', { name: 'Home' }).click();
  await page.getByRole('button', { name: 'Skip for now' }).click(); // Next up shows three at most
  await expect(
    page.getByRole('region', { name: 'Next up' }).getByRole('button', { name: 'Back up now' }),
  ).toBeVisible();
  await badge.click();
  await expect(pop(page)).toContainText('Paused: the browser needs your OK to keep updating Autosave.quotato.');
  await pop(page).getByRole('button', { name: 'Resume' }).click();
  await expect(pop(page)).toContainText('Kept up to date in Autosave.quotato.');
  await expect(badge).toHaveAttribute('data-badge', 'backed-up');

  const good = await fileBytes(page);
  await setFile(page, { closeFails: true });
  await addSourceByHook(page, 'Not written');
  await page.clock.fastForward(31_000);
  await expect(pop(page)).toContainText(
    'Autosave.quotato wasn’t updated. The browser didn’t write the file (InvalidStateError).',
  );
  await expect(pop(page).getByRole('button', { name: 'Choose another file' })).toBeVisible();
  await expect(badge).not.toHaveAttribute('data-badge', 'backed-up');
  expect(await fileBytes(page)).toEqual(good);
  await setFile(page, { closeFails: false });
  await pop(page).getByRole('button', { name: 'Try again' }).click();
  await expect(pop(page)).toContainText('Kept up to date in Autosave.quotato.');
  expect(await fileBytes(page)).not.toEqual(good);

  // Another project can't keep the same file.
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Other');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await badge.click();
  await pop(page).getByRole('button', { name: 'Keep a file updated' }).click();
  await expect(pop(page)).toContainText(
    'Autosave.quotato already keeps another project’s backup. Pick a different file.',
  );
  await expect(pop(page).getByRole('button', { name: 'Keep a file updated' })).toBeVisible();
});

test('a tab that loses the project mid-write leaves what the file is missing to the tab that has it', async ({
  page,
  context,
}) => {
  await context.addInitScript(fileStub);
  await page.clock.install();
  await keepFile(page);
  const id = new URL(page.url()).searchParams.get('id');
  await setFile(page, { holdNext: true });
  await addSourceByHook(page, 'Held');
  await page.clock.fastForward(31_000);
  await expect.poll(() => writes(page)).toBe(2);

  const b = await context.newPage();
  await b.goto(page.url());
  await setFile(b, { holdNext: true }); // the new tab's catch-up write waits until the old one has finished
  await b.getByRole('button', { name: 'Use it here' }).click();
  await expect(b.getByText('Saved', { exact: true })).toBeVisible();
  await addSourceByHook(b, 'In the new tab');
  const closes = (p: Page) => p.evaluate(() => (window as unknown as F).__file.closes);
  await page.evaluate(() => (window as unknown as F).__file.release());
  await expect.poll(() => closes(page)).toBe(2);
  const due = () => b.evaluate((id) => JSON.parse(localStorage.getItem(`quotato:file:${id}`) ?? '{}').due, id);
  expect(await due()).toBe(true);
  await expect.poll(() => writes(b)).toBe(1);
  await b.evaluate(() => (window as unknown as F).__file.release());
  await expect.poll(() => closes(b)).toBe(1);
  await expect.poll(due).toBe(false);
});

test('an open Start drops Backed up once a backup is a day old', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Day old');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await Promise.all([page.waitForEvent('download'), backUp(page)]);
  await page.goto('/');
  const row = page.getByRole('link', { name: /Day old/ });
  await expect(row).toContainText('Backed up');
  await page.clock.fastForward('25:00:00');
  await expect(row).not.toContainText('Backed up');
});

// VD11: on ChromeOS the sign-out warning stays, download or not, until the student says the backup is in Drive.
test.describe('on a Chromebook', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (X11; CrOS x86_64 16181.61.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  });
  test('the sign-out warning stays after a download and a kept file, until My backup is in my Google Drive, per project', async ({
    page,
  }) => {
    await page.addInitScript(fileStub);
    const warning = page
      .getByRole('status')
      .filter({ hasText: 'This Chromebook may clear your work when you sign out' });
    const create = async (title: string) => {
      await page.goto('/');
      await page.getByRole('button', { name: 'New project' }).click();
      await page.getByLabel('Project title').fill(title);
      await page.getByRole('button', { name: 'Create project' }).click();
      await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    };
    await create('Drive');
    await expect(warning).toBeVisible();
    await page.locator('button[data-badge]').click();
    const backup = page.getByRole('dialog', { name: 'Backup' });
    await expect(backup).toContainText('Pick a file in your Google Drive folder');
    await Promise.all([page.waitForEvent('download'), backup.getByRole('button', { name: 'Back up now' }).click()]);
    await backup.getByRole('button', { name: 'Keep a file updated' }).click();
    await expect(backup).toContainText('Kept up to date in Autosave.quotato.');
    await page.keyboard.press('Escape');
    await expect(warning).toBeVisible();

    // Ticking it takes the warning away, box and all.
    await warning.getByRole('checkbox', { name: 'My backup is in my Google Drive' }).click();
    await expect(warning).toHaveCount(0);
    const url = page.url();
    await page.reload();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await expect(warning).toHaveCount(0);

    await create('Another');
    await expect(warning).toBeVisible();
    await page.goto(url);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await expect(warning).toHaveCount(0);
  });
});
