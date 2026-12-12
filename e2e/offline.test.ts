import { appendFileSync, copyFileSync, cpSync, readFile, readFileSync } from 'node:fs';
import { type AddressInfo, createServer, type Server } from 'node:http';
import { extname, join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { frameOf, matchesQuote, openInReader, readerReady, saveSelection, selectQuote } from './anchor';
import { replay } from './replay';

// V8 exit (decision 0017): once Quotato has loaded online, a project reopens offline and reads, captures, checks and
// exports; a source pasted offline is looked up when the network comes back. Chromium only: the harness can't
// show Firefox's or WebKit's service workers (V8 run notes).
test.use({ serviceWorkers: 'allow' });

const JOULE = 'packages/fixtures/pdfs/arxiv-2410.24217-joule-expansion-quantum-gas.pdf';
const QUOTE =
  'In these experiments, a gas is initially confined to a part of a thermally insulated vessel and then allowed to freely expand and fill the entire volume without doing work on its surroundings.';

test('offline: a project reopens, reads, captures, checks and exports; a lookup pasted offline fills in later', async ({
  page,
  context,
}) => {
  await replay(context);
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  expect(await openInReader(page, JOULE)).toEqual({ pages: 6 });
  const id = new URL(page.url()).searchParams.get('id');

  await context.setOffline(true);
  await page.reload();
  expect(await readerReady(page)).toEqual({ pages: 6 });
  expect(await selectQuote(frameOf(page), 1, QUOTE)).toBe(true);
  expect(matchesQuote((await saveSelection(page)).quote, QUOTE)).toBe(true);

  await page.goto(`/p/bibliography/?id=${id}`);
  const aside = page.getByRole('complementary');
  await aside.getByRole('button', { name: 'Check my bibliography' }).click();
  await expect(aside.getByText('Checking…')).toHaveCount(0);
  await expect(aside.getByText('The check didn’t finish', { exact: false })).toHaveCount(0);
  await page.getByRole('button', { name: 'Export' }).click();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: /\.txt/ }).click(),
  ]);
  expect(readFileSync((await file.path()) as string, 'utf8')).toContain('A Source.'); // MLA title case

  await page.goto(`/p/sources/?id=${id}`);
  await page.getByRole('button', { name: 'Add source' }).click();
  const box = page.getByRole('dialog').getByLabel('Paste a DOI, ISBN or web address');
  await box.fill('10.1353/cj.2011.0009');
  await box.press('Enter');
  await expect(page.locator('li[data-source]')).toHaveCount(2);
  await context.setOffline(false);
  await expect(page.locator('li[data-source]').filter({ hasText: 'Hollywood Gossip as Public Sphere' })).toHaveCount(1);
});

// A host of its own: a copy of the build on a plain static server, so a test can deploy over it. Python's would do,
// but its listen queue of 5 resets the precache's burst of requests.
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
};
const servers: Server[] = [];
test.afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});
async function host(dir: string) {
  cpSync('apps/web/build', dir, { recursive: true });
  const server = createServer((req, res) => {
    const path = join(dir, new URL(req.url ?? '/', 'http://host').pathname.replace(/\/$/, '/index.html'));
    readFile(path, (err, body) =>
      err
        ? res.writeHead(404).end()
        : res.writeHead(200, { 'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream' }).end(body),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, worker: join(dir, 'service-worker.js') };
}
const checkForUpdate = (page: Page) =>
  page.evaluate(async () => {
    await (await navigator.serviceWorker.getRegistration())?.update();
  });
const READY = 'A new version of Quotato is ready.';

type Tab = { quotato: { session: { unsaved: boolean; track(work: () => Promise<void>): Promise<void> } } };
type Marked = Tab & { stayed?: boolean; release?: () => void };
const stayed = (p: Page) => p.evaluate(() => (window as unknown as Marked).stayed);

test('a new version waits for Reload in any tab; then each tab reloads once its saves are in, except one holding a refused write', async ({
  page,
  context,
}, info) => {
  const site = await host(info.outputPath('site'));
  await page.goto(`${site.origin}/`);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // a page from before the worker isn't its to update
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Update');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  const start = await context.newPage();
  await start.goto(`${site.origin}/`);
  const held = await context.newPage(); // the same project, read-only here, with a write the browser refused
  await held.goto(page.url());
  await expect(held.getByRole('button', { name: 'Use it here' })).toBeVisible();

  appendFileSync(site.worker, '\n// the next release');
  await checkForUpdate(start);
  for (const p of [start, page, held]) await expect(p.getByText(READY)).toBeVisible();

  // The project tab has a save in flight: it reloads only once that lands.
  await page.evaluate(() => {
    const w = window as unknown as Marked;
    w.stayed = true;
    w.quotato.session.track(() => new Promise<void>((r) => (w.release = r)));
  });
  await held.evaluate(() => {
    const w = window as unknown as Marked;
    w.stayed = true;
    w.quotato.session.unsaved = true;
  });
  const reloaded = start.waitForEvent('load');
  await start.getByRole('button', { name: 'Reload' }).click();
  await reloaded;
  await expect(start.getByText(READY)).toHaveCount(0);
  await page.waitForTimeout(1000);
  expect(await stayed(page)).toBe(true);

  const saved = page.waitForEvent('load');
  await page.evaluate(() => (window as unknown as Marked).release?.());
  await saved;
  await expect(page.getByText(READY)).toHaveCount(0);
  await expect(held.getByText(READY)).toBeVisible();
  expect(await stayed(held)).toBe(true);
});

test('the kill switch deletes Quotato’s caches and leaves the app on the network, without a reload loop', async ({
  page,
  context,
}, info) => {
  const site = await host(info.outputPath('site'));
  await page.goto(`${site.origin}/`);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  expect(await page.evaluate(() => caches.keys())).toEqual([expect.stringMatching(/^quotato-/)]);

  copyFileSync(join(site.worker, '../sw-kill.js'), site.worker); // the deploy decision 0017 describes
  const reloaded = page.waitForEvent('load');
  await checkForUpdate(page);
  await reloaded;
  await expect.poll(() => page.evaluate(() => caches.keys())).toEqual([]);
  let loads = 0;
  page.on('load', () => loads++);
  await page.waitForTimeout(1000);
  expect(loads).toBe(0);
  await page.reload();
  await expect(page.getByRole('button', { name: 'New project' })).toBeVisible();
  await context.setOffline(true);
  await expect(page.reload()).rejects.toThrow();
});
