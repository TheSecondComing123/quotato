import { readFileSync } from 'node:fs';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { frameOf, openInReader, saved, saveSelection, selectQuote } from './anchor';
import { backUp, titles } from './sources';

// Folder storage (decision 0018). Each context's OPFS stands in for the folder the student picks; `sync` copies one
// browser's files into another's folder, as Drive does: its own file and any attachment the other lacks.
type Passage = { pdf: string; page: number; quote: string };
const { passages } = JSON.parse(readFileSync('packages/fixtures/passages.json', 'utf8')) as { passages: Passage[] };
const JOULE = 'arxiv-2410.24217-joule-expansion-quantum-gas.pdf';
const chosen = passages.filter((p) => p.pdf === JOULE).slice(0, 2);

function folderStub() {
  const f = { query: 'granted' as PermissionState, fail: '' };
  Object.assign(window, {
    __folder: f,
    showDirectoryPicker: async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle('Quotato', { create: true }),
  });
  const proto = FileSystemHandle.prototype as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
  const query = proto.queryPermission as (...a: unknown[]) => Promise<PermissionState>;
  proto.queryPermission = function (this: FileSystemHandle, ...a: unknown[]) {
    return f.query === 'granted' ? query.apply(this, a) : Promise.resolve(f.query);
  };
  proto.requestPermission = async () => {
    f.query = 'granted';
    return 'granted';
  };
  // While `fail` names an error, every write to the folder rejects with it, as when the disk is full or a file is locked.
  const createWritable = FileSystemFileHandle.prototype.createWritable;
  FileSystemFileHandle.prototype.createWritable = function (this: FileSystemFileHandle, ...a) {
    return f.fail ? Promise.reject(new DOMException('write refused', f.fail)) : createWritable.apply(this, a);
  };
}

async function browserWithFolder(ctx: BrowserContext) {
  await ctx.addInitScript(folderStub);
  return ctx.newPage();
}

type Tree = Record<string, { data: number[]; modified: number }>;
// Every file in the folder, by path. Polls skip the bytes: copying a PDF out as numbers takes seconds under load.
const tree = (page: Page, withData = true) =>
  page.evaluate(async (withData) => {
    const out: Record<string, { data: number[]; modified: number }> = {};
    const walk = async (d: FileSystemDirectoryHandle, path: string) => {
      for await (const [name, h] of d as unknown as AsyncIterable<[string, FileSystemHandle]>) {
        if (h.kind === 'directory') await walk(h as FileSystemDirectoryHandle, `${path}${name}/`);
        else {
          const file = await (h as FileSystemFileHandle).getFile();
          const data = withData ? [...new Uint8Array(await file.arrayBuffer())] : [];
          out[`${path}${name}`] = { data, modified: file.lastModified };
        }
      }
    };
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('Quotato', { create: true }), '');
    return out;
  }, withData);
const listing = (page: Page) => tree(page, false);
const device = (page: Page) => page.evaluate(() => localStorage.getItem('quotato:device'));
// Set by this browser's first write.
async function deviceOf(page: Page) {
  await expect.poll(() => device(page)).not.toBeNull();
  return (await device(page)) as string;
}
const deviceFiles = (t: Tree, dev: string | null) => Object.keys(t).filter((p) => p.endsWith(`/${dev}.quotato`));

async function plant(page: Page, files: Record<string, number[]>) {
  await page.evaluate(async (files) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle('Quotato', { create: true });
    for (const [path, data] of Object.entries(files)) {
      const parts = path.split('/');
      let d = root;
      for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
      const w = await (await d.getFileHandle(parts.at(-1) as string, { create: true })).createWritable();
      await w.write(new Uint8Array(data));
      await w.close();
    }
  }, files);
}

async function sync(from: Page, to: Page, { attachments = true } = {}) {
  const [a, b, dev] = await Promise.all([tree(from), tree(to), device(from)]);
  const files: Record<string, number[]> = {};
  for (const [path, f] of Object.entries(a))
    if (path.endsWith(`/${dev}.quotato`) || (attachments && path.startsWith('attachments/') && !b[path]))
      files[path] = f.data;
  await plant(to, files);
}

const summary = (page: Page) =>
  page.evaluate(() => (window as unknown as { quotato: { summary(): Promise<unknown> } }).quotato.summary());
type Hook = {
  quotato: {
    session: { write(f: (doc: unknown) => void): void };
    createSource(d: unknown, i: object): string;
    tombstone(d: unknown, kind: string, id: string): void;
    listNotes(d: unknown, sourceId?: string): { id: string }[];
  };
};
const addSource = (page: Page, title: string) =>
  page.evaluate((title) => {
    const h = (window as unknown as Hook).quotato;
    h.session.write((doc) => h.createSource(doc, { csl: { type: 'book', title } }));
  }, title);
const focus = (page: Page) => page.evaluate(() => dispatchEvent(new Event('focus')));
async function connect(page: Page) {
  await page.getByRole('group', { name: 'Your folder' }).getByRole('button', { name: 'Connect a folder' }).click();
  await expect(page.getByRole('group', { name: 'Your folder' })).toContainText('Projects are saved in Quotato.');
}
const folderSays = (page: Page) => page.getByRole('group', { name: 'Your folder' });
// Writes to the folder fail with this error until it's '' again.
const failWrites = (page: Page, error: string) =>
  page.evaluate((error) => Object.assign((window as unknown as { __folder: object }).__folder, { fail: error }), error);

test('a project goes into the folder and opens equal on another computer; edits on both end up in each, and a deletion is announced', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  await page.context().addInitScript(folderStub);
  expect(await openInReader(page, `packages/fixtures/pdfs/${JOULE}`)).toEqual({ pages: 6 });
  for (const p of chosen) {
    expect(await selectQuote(frameOf(page), p.page, p.quote)).toBe(true);
    await saveSelection(page);
  }
  await saved(page);
  const projectUrl = page.url();

  // Picking a folder writes every project in this browser: the PDF and its page text once, then this browser's file.
  await page.goto('/');
  await connect(page);
  await expect(folderSays(page)).toContainText('Projects are saved in Quotato.');
  await expect
    .poll(async () => deviceFiles(await listing(page), await deviceOf(page)))
    .toEqual([`Reading/${await deviceOf(page)}.quotato`]);
  const written = await tree(page);
  expect(Object.keys(written).filter((p) => p.startsWith('attachments/'))).toHaveLength(2); // the PDF, its page text
  await page.goto(projectUrl);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const before = await summary(page);

  // A computer that never had it: connect the same folder, and the project is on Start.
  const other = await browser.newContext();
  const b = await browserWithFolder(other);
  await b.goto('/');
  await sync(page, b);
  await connect(b);
  const row = b.getByRole('button', { name: /Reading/ });
  await expect(row).toContainText('In your folder');
  await row.click();
  await expect(b).toHaveURL(/\/p\/\?id=/);
  await expect(b.getByText('Saved', { exact: true })).toBeVisible();
  expect(await summary(b)).toEqual(before);
  await b.getByRole('link', { name: /^Sources/ }).click();
  await expect.poll(async () => deviceFiles(await listing(b), await device(b))).toHaveLength(1);

  // Edits on both, whichever is written first: each ends with both.
  await addSource(page, 'From the laptop');
  await addSource(b, 'From the Chromebook');
  await page.waitForTimeout(4_000); // past the 3 s save, in both
  await sync(b, page);
  await sync(page, b);
  await focus(page);
  await focus(b);
  await page.getByRole('link', { name: /^Sources/ }).click();
  for (const p of [page, b])
    for (const t of ['From the laptop', 'From the Chromebook'])
      await expect(titles(p).filter({ hasText: t })).toHaveCount(1);

  // The rewrite after those edits left the attachments as they were.
  const after = await tree(page);
  for (const path of Object.keys(written).filter((p) => p.startsWith('attachments/')))
    expect(after[path]?.modified).toBe(written[path]?.modified);

  // A note deleted on one computer is gone on the other, which says so.
  await page.evaluate(() => {
    const h = (window as unknown as Hook).quotato;
    h.session.write((doc) => h.tombstone(doc, 'note', (h.listNotes(doc)[0] as { id: string }).id));
  });
  await page.waitForTimeout(4_000);
  await sync(page, b);
  await focus(b);
  await expect(
    b.getByRole('status').filter({ hasText: 'Brought in changes from another computer. Removed there: 1 note.' }),
  ).toBeVisible();
  await other.close();
});

test('a revoked permission keeps edits in the browser until Reconnect; leaving the project writes what was due', async ({
  page,
}) => {
  await page.context().addInitScript(folderStub);
  await page.goto('/');
  await connect(page);
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Away');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const dev = await deviceOf(page);
  await expect.poll(async () => deviceFiles(await listing(page), dev)).toEqual([`Away/${dev}.quotato`]);
  const badge = page.locator('button[data-badge]');
  await expect(badge).toHaveText('Saved to your folder');
  // The browser's own "Saved" is announced, not shown: with a folder the badge says it once.
  expect((await page.getByText('Saved', { exact: true }).boundingBox())?.height).toBe(1);
  await expect(page.getByText('Saved', { exact: true })).toHaveCSS('clip-path', /inset\(50%\)/);

  // Leaving right after an edit, before the 3 s save: the write goes out anyway.
  await addSource(page, 'Left quickly');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible(); // in the browser, not yet the folder
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  const text = async () =>
    new TextDecoder().decode(new Uint8Array((await tree(page))[`Away/${dev}.quotato`]?.data ?? []));
  await expect.poll(text).toContain('Left quickly');

  await page.evaluate(() => Object.assign((window as unknown as { __folder: object }).__folder, { query: 'prompt' }));
  await page.getByRole('link', { name: /Away/ }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await addSource(page, 'While away');
  await page.waitForTimeout(4_000);
  expect(await text()).not.toContain('While away');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible(); // in the browser, not yet the folder
  await expect(badge).toHaveText('Not in your folder yet');
  await badge.click();
  await expect(page.getByRole('dialog', { name: 'Where this project is' })).toContainText('needs your OK');
  await page.keyboard.press('Escape');
  await page.goBack();
  const row = page.getByRole('link', { name: /Away/ });
  await expect(row).toContainText('Not in your folder yet');
  await expect(folderSays(page)).toContainText('Quotato needs your OK to keep using Quotato.');
  await folderSays(page).getByRole('button', { name: 'Reconnect' }).click();
  await expect.poll(text).toContain('While away');
  await expect(row).toContainText('Saved to your folder');
});

test('a write the folder refuses shows Not saved to your folder here and on Start until Try again writes it', async ({
  page,
}) => {
  await page.context().addInitScript(folderStub);
  await page.goto('/');
  await connect(page);
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Refused');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  const dev = await deviceOf(page);
  const badge = page.locator('button[data-badge]');
  await expect(badge).toHaveText('Saved to your folder');
  const text = async () =>
    new TextDecoder().decode(new Uint8Array((await tree(page))[`Refused/${dev}.quotato`]?.data ?? []));
  const why = page.getByRole('dialog', { name: 'Where this project is' });

  await failWrites(page, 'NoModificationAllowedError');
  await addSource(page, 'Refused once');
  await expect(badge).toHaveText('Not saved to your folder', { timeout: 10_000 }); // 3 s after the edit, then the write
  await badge.click();
  await expect(why).toContainText('The browser didn’t write the file (NoModificationAllowedError).');
  await page.keyboard.press('Escape');
  expect(await text()).not.toContain('Refused once');

  // Leaving tries once more; Start says the same.
  await page.goBack();
  const row = page.getByRole('link', { name: /Refused/ });
  await expect(row).toContainText('Not saved to your folder');

  // A full disk reads the same: a failed write to the folder isn't the browser's own storage running out.
  await failWrites(page, 'QuotaExceededError');
  await row.click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await expect(badge).toHaveText('Not saved to your folder');
  await badge.click();
  await expect(why).toContainText('(QuotaExceededError)');
  await expect(page.getByRole('alert').filter({ hasText: 'out of storage space' })).toHaveCount(0);

  await failWrites(page, '');
  await why.getByRole('button', { name: 'Try again' }).click();
  await expect(badge).toHaveText('Saved to your folder');
  await expect.poll(text).toContain('Refused once');
});

// VD11: a managed sign-out can clear a Chromebook, Downloads included. The warning offers a folder, then stays until
// the student says that folder is in Drive; the answer holds for every project.
test.describe('on a Chromebook', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (X11; CrOS x86_64 16181.61.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  });
  test('the sign-out warning offers a folder and stays until it’s in Google Drive', async ({ page }) => {
    await page.context().addInitScript(folderStub);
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
    await expect(warning).toContainText('Connect a folder in your Google Drive');
    await Promise.all([page.waitForEvent('download'), backUp(page)]);
    await expect(warning).toBeVisible(); // a download lands in Downloads, which a sign-out clears too
    await warning.getByRole('button', { name: 'Connect a folder' }).click();
    await expect(warning).toContainText('Is your folder in Google Drive?');
    await expect(page.locator('button[data-badge]')).toHaveText('Saved to your folder');

    await warning.getByRole('checkbox', { name: 'My folder is in Google Drive' }).click();
    await expect(warning).toHaveCount(0);
    await page.reload();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await expect(warning).toHaveCount(0);
    await create('Another');
    await expect(warning).toHaveCount(0);
  });

  test('a failed save brings the warning back until Try again writes the project', async ({ page }) => {
    await page.context().addInitScript(folderStub);
    const warning = page
      .getByRole('status')
      .filter({ hasText: 'This Chromebook may clear your work when you sign out' });
    const badge = page.locator('button[data-badge]');
    await page.goto('/');
    await page.getByRole('button', { name: 'New project' }).click();
    await page.getByLabel('Project title').fill('Drive');
    await page.getByRole('button', { name: 'Create project' }).click();
    await warning.getByRole('button', { name: 'Connect a folder' }).click();
    await expect(badge).toHaveText('Saved to your folder');
    await warning.getByRole('checkbox', { name: 'My folder is in Google Drive' }).click();
    await expect(warning).toHaveCount(0);

    await failWrites(page, 'NoModificationAllowedError');
    await addSource(page, 'Not in Drive');
    await expect(warning).toContainText(
      'The last save to your folder didn’t work, so this project is only on this Chromebook',
    );
    await expect(badge).toHaveText('Not saved to your folder', { timeout: 10_000 });

    await failWrites(page, '');
    await badge.click();
    await page
      .getByRole('dialog', { name: 'Where this project is' })
      .getByRole('button', { name: 'Try again' })
      .click();
    await expect(badge).toHaveText('Saved to your folder');
    await expect(warning).toHaveCount(0);
  });
});

test('two projects with one title get two folders; one browser’s file alone won’t open as a backup', async ({
  page,
}) => {
  await page.context().addInitScript(folderStub);
  await page.goto('/');
  await connect(page);
  for (let i = 0; i < 2; i++) {
    await page.goto('/');
    await page.getByRole('button', { name: 'New project' }).click();
    await page.getByLabel('Project title').fill('Same');
    await page.getByRole('button', { name: 'Create project' }).click();
    await expect(page).toHaveURL(/\/p\/\?id=/);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await expect.poll(async () => deviceFiles(await listing(page), await device(page)).length).toBe(i + 1);
  }
  const dev = await deviceOf(page);
  const paths = deviceFiles(await tree(page), dev);
  expect(new Set(paths.map((p) => p.split('/')[0])).size).toBe(2);

  await page.goto('/');
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Open a backup' }).click(),
  ]);
  await chooser.setFiles({
    name: 'Same.quotato',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from((await tree(page))[paths[0] as string]?.data ?? []),
  });
  await expect(page.getByText('it’s one part of a Quotato folder', { exact: false })).toBeVisible();
});

test('a project whose PDF hasn’t synced yet opens without it, and the PDF comes in once it arrives', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await page.context().addInitScript(folderStub);
  expect(await openInReader(page, `packages/fixtures/pdfs/${JOULE}`)).toEqual({ pages: 6 });
  await page.goto('/');
  await connect(page);
  await expect
    .poll(async () => Object.keys(await listing(page)).filter((p) => p.startsWith('attachments/')))
    .toHaveLength(2);

  const other = await browser.newContext();
  const b = await browserWithFolder(other);
  await b.goto('/');
  await sync(page, b, { attachments: false });
  // Drive keeps a "[Conflict]" copy when one computer writes twice faster than it syncs: read like any other file.
  const dev = await deviceOf(page);
  const t = await tree(page);
  await plant(b, { [`Reading/${dev} [Conflict].quotato`]: t[`Reading/${dev}.quotato`]?.data ?? [] });
  await connect(b);
  await b.getByRole('button', { name: /Reading/ }).click();
  await expect(b).toHaveURL(/\/p\/\?id=/);
  await expect(b.getByText('Saved', { exact: true })).toBeVisible();
  const files = async () => Object.keys(((await summary(b)) as { blobs: object }).blobs);
  expect(await files()).toEqual([]);
  await sync(page, b);
  await focus(b);
  await expect.poll(files).toHaveLength(1);
  await other.close();
});

// A merge whose result fails the importer's checks (decision 0018). Two computers each attach a PDF that fits a backup
// alone and not with the other's. The size check counts what the project says each file weighs, so the files needn't exist.
type Claims = {
  quotato: {
    session: { write(f: (doc: unknown) => void): void; doc: unknown };
    listSources(d: unknown): { id: string; csl: { title: string }; blobs: Record<string, { name: string }> }[];
    addBlobRef(d: unknown, sourceId: string, ref: object): void;
  };
};
const claimFile = (page: Page, name: string, sha: string) =>
  page.evaluate(
    ({ name, sha }) => {
      const h = (window as unknown as Claims).quotato;
      h.session.write((doc) => {
        const s = h.listSources(doc).find((s) => s.csl.title === 'Papers') as { id: string };
        h.addBlobRef(doc, s.id, { sha256: sha, mime: 'application/pdf', bytes: 200 * 1024 * 1024, name });
      });
    },
    { name, sha },
  );
type YMap = { get(k: string): YMap; delete(k: string): void };
const unclaimFile = (page: Page, sha: string) =>
  page.evaluate((sha) => {
    const h = (window as unknown as Claims).quotato;
    h.session.write((doc) => {
      const s = h.listSources(doc).find((s) => s.csl.title === 'Papers') as { id: string };
      (doc as { getMap(n: string): YMap }).getMap('sources').get(s.id).get('blobs').delete(sha);
    });
  }, sha);
const claimed = (page: Page) =>
  page.evaluate(() => {
    const h = (window as unknown as Claims).quotato;
    return h.listSources(h.session.doc).flatMap((s) => Object.values(s.blobs).map((b) => b.name));
  });
const fileText = async (page: Page, path: string) =>
  new TextDecoder().decode(new Uint8Array((await tree(page))[path]?.data ?? []));

// This browser's project has one such PDF and the folder holds another computer's with the other: the merge fails on
// the open project's next focus.
async function failedMerge(page: Page, browser: { newContext(): Promise<BrowserContext> }) {
  await page.context().addInitScript(folderStub);
  await page.goto('/');
  await connect(page);
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Two big');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const projectUrl = page.url();
  await addSource(page, 'Papers');
  const own = `Two big/${await deviceOf(page)}.quotato`;
  await expect.poll(() => fileText(page, own)).toContain('Papers');

  const other = await browser.newContext();
  const b = await browserWithFolder(other);
  await b.goto('/');
  await sync(page, b);
  await connect(b);
  await b.getByRole('button', { name: /Two big/ }).click();
  await expect(b).toHaveURL(/\/p\/\?id=/);
  await expect(b.getByText('Saved', { exact: true })).toBeVisible();
  await claimFile(b, 'from-b.pdf', 'b'.repeat(64));
  await expect.poll(async () => fileText(b, `Two big/${await deviceOf(b)}.quotato`)).toContain('from-b.pdf');
  await sync(b, page);

  await claimFile(page, 'from-a.pdf', 'a'.repeat(64));
  await expect.poll(() => fileText(page, own)).toContain('from-a.pdf');
  await focus(page);
  const banner = page.getByRole('status').filter({ hasText: 'weren’t brought in' });
  await expect(banner).toContainText('it unpacks to more than 300 MB');
  return { banner, b, other, own, projectUrl };
}

test('a merge that fails its checks offers what the other computer wrote as a copy, and leaves the project and the folder as they were', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { banner, b, other, own, projectUrl } = await failedMerge(page, browser);
  await expect(banner.getByRole('button', { name: 'Open as a copy' })).toBeVisible();

  // Opened again, the project finds the failure again; its own file is rewritten as it opens, so the folder is read after.
  const wrote = (await tree(page))[own]?.modified as number;
  await page.reload();
  await expect(banner.getByRole('button', { name: 'Open as a copy' })).toBeVisible();
  await expect.poll(async () => (await listing(page))[own]?.modified).toBeGreaterThan(wrote);
  const folderBefore = await tree(page);
  const mine = await summary(page);
  expect(await claimed(page)).toEqual(['from-a.pdf']);

  await banner.getByRole('button', { name: 'Open as a copy' }).click();
  await expect.poll(() => page.url()).not.toBe(projectUrl);
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await expect(page.getByRole('alert').filter({ hasText: 'Restored “Two big”.' })).toBeVisible();
  await expect(banner).toHaveCount(0);
  // The copy holds what the other computer has, which is all that computer's project holds.
  await page.getByRole('link', { name: /^Sources/ }).click();
  await expect(titles(page).filter({ hasText: 'Papers' })).toHaveCount(1);
  expect(await claimed(page)).toEqual(['from-b.pdf']);
  const records = async (p: Page) => {
    const { meta, ...rest } = ((await summary(p)) as { records: Record<string, unknown> }).records;
    return rest;
  };
  expect(await records(page)).toEqual(await records(b));

  // No file that was in the folder has changed.
  const folderAfter = await tree(page);
  for (const [path, f] of Object.entries(folderBefore)) expect(folderAfter[path]?.data, path).toEqual(f.data);

  // The open project is as it was, and the copy is a project of its own on Start.
  await page.goto('/');
  await expect(page.getByRole('link', { name: /Two big/ })).toHaveCount(2);
  await page.goto(projectUrl);
  await expect(banner).toBeVisible();
  expect(await summary(page)).toEqual(mine);
  await other.close();
});

test('a failed merge is told once each time the project opens, tried again on every focus, and clears once it passes', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { banner, other } = await failedMerge(page, browser);

  await banner.getByRole('button', { name: 'Got it' }).click();
  await focus(page);
  await page.waitForTimeout(1_000); // the check on that focus has run
  await expect(banner).toHaveCount(0);
  await page.reload();
  await expect(banner).toBeVisible();

  // Without its own PDF the project merges with the other computer's: the same focus that tried before now brings it in.
  await unclaimFile(page, 'a'.repeat(64));
  await focus(page);
  await expect(banner).toHaveCount(0);
  await expect.poll(() => claimed(page)).toEqual(['from-b.pdf']);
  await other.close();
});

test('a project that fails its checks with no other computer’s file says so without offering a copy', async ({
  page,
}) => {
  await page.context().addInitScript(folderStub);
  await page.goto('/');
  await connect(page);
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Alone');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await addSource(page, 'Papers');
  await claimFile(page, 'one.pdf', '1'.repeat(64));
  await claimFile(page, 'two.pdf', '2'.repeat(64));
  const own = `Alone/${await deviceOf(page)}.quotato`;
  await expect.poll(() => fileText(page, own)).toContain('two.pdf');
  await focus(page);
  const banner = page.getByRole('status').filter({ hasText: 'doesn’t pass its checks' });
  await expect(banner).toContainText('it unpacks to more than 300 MB');
  await expect(banner.getByRole('button', { name: 'Open as a copy' })).toHaveCount(0);
});
