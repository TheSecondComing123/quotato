import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { replay } from './replay';
import { rows } from './sources';

// V1 Start (v1-plan.md): first run, Keep these together, Save as a project, the save guard and the
// offline queue. Runs in all three engines.

type W = { quotato: { lastCopy?: { html: string; text: string } } };

async function setUp(context: BrowserContext, browserName: string, before?: (url: string) => Promise<void>) {
  await replay(context, before);
  // Firefox and WebKit write to the clipboard on a click without a permission (and refuse these names).
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
}

const box = (page: Page) => page.getByLabel('Paste a DOI, ISBN or web address');
const cards = (page: Page) => page.locator('li[data-source]');
const cited = (page: Page) => cards(page).locator('[data-mode=entry] .citation');
const offer = (page: Page) => page.getByRole('region', { name: 'Keep these together?' });

async function paste(page: Page, value: string) {
  await box(page).fill(value);
  await box(page).press('Enter');
}

async function start(page: Page) {
  await page.goto('/');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
}

async function saveAsProject(page: Page, title: string) {
  await offer(page).getByRole('button', { name: 'Save as a project' }).click();
  const sheet = page.locator('dialog[open]');
  await sheet.getByLabel('Project title').fill(title);
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  return sheet;
}

// A readwrite transaction kept busy on Quick cite's store holds every later write uncommitted until release().
async function holdWrites(page: Page) {
  await page.evaluate(
    (name) =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open(name);
        open.onsuccess = () => {
          const store = open.result.transaction('updates', 'readwrite').objectStore('updates');
          let hold = true;
          Object.assign(window, {
            release: () => {
              hold = false;
            },
          });
          const spin = () => {
            if (hold) store.count().onsuccess = spin;
          };
          spin();
          resolve();
        };
      }),
    await quickDb(page),
  );
  return () => page.evaluate(() => (window as unknown as { release(): void }).release());
}

async function newProjectAndBack(page: Page, title: string) {
  await page.getByRole('button', { name: 'New project' }).click();
  await page.locator('dialog[open]').getByLabel('Project title').fill(title);
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  await page.goto('/');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
}

const quickDb = (page: Page) => page.evaluate(() => `quotato:${localStorage.getItem('quotato:quick-cite')}`);
const projectDbs = (page: Page) =>
  page.evaluate(async () => (await indexedDB.databases()).filter((d) => d.name?.startsWith('quotato:')).length);

test('first run: paste to a copied citation in under 10 s of app time', async ({ page, context, browserName }) => {
  await setUp(context, browserName);
  const t0 = Date.now();
  await page.goto('/');
  await expect(box(page)).toBeFocused();
  await expect(page.getByText('No projects yet.')).toBeVisible();
  await page.keyboard.insertText('10.1353/cj.2011.0009');
  await page.keyboard.press('Enter');
  await expect(cited(page)).toContainText('Frost, Jennifer.');
  await page.getByRole('button', { name: 'Copy citation' }).click();
  await page.waitForFunction(() => (window as unknown as W).quotato.lastCopy);
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  const ms = Date.now() - t0;
  console.log(`first run, ${browserName}: ${ms} ms`);
  expect(ms).toBeLessThan(10_000);
  await expect(page.getByRole('button', { name: 'Copy citation' })).toBeVisible(); // back after 1.5 s
});

test('Keep these together shows from the second citation, and Not now hides it until the fifth', async ({
  page,
  context,
  browserName,
}) => {
  await setUp(context, browserName);
  await start(page);
  const dois = ['10.1353/cj.2011.0009', '10.1353/sor.2004.0067', '10.1353/gpq.2020.0020', '10.1353/gpq.2017.0046'];
  await paste(page, dois[0] as string);
  await expect(cited(page)).toHaveCount(1);
  await expect(offer(page)).toHaveCount(0);
  await paste(page, dois[1] as string);
  await expect(offer(page)).toContainText('Save these 2 citations as a project');
  await offer(page).getByRole('button', { name: 'Not now' }).click();
  await expect(offer(page)).toHaveCount(0);
  for (const d of dois.slice(2)) await paste(page, d);
  await expect(cards(page)).toHaveCount(4);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(cards(page)).toHaveCount(4);
  await expect(offer(page)).toHaveCount(0);
  await paste(page, '9780374500016');
  await expect(offer(page)).toContainText('Save these 5 citations as a project');
  // Dismissed again, it stays hidden, and moving them stays a quiet button away.
  await offer(page).getByRole('button', { name: 'Not now' }).click();
  await expect(offer(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Save as a project' }).click();
  await expect(page.locator('dialog[open]').getByRole('heading', { name: 'Save as a project' })).toBeVisible();
});

test('leaving while a paste is still being stored asks first, and staying keeps the source', async ({
  page,
  context,
  browserName,
}) => {
  await setUp(context, browserName);
  await start(page);
  await newProjectAndBack(page, 'Elsewhere');
  const release = await holdWrites(page);
  await paste(page, '10.1353/cj.2011.0009');
  await expect(page.getByText('Saving…')).toBeVisible();
  // Closing or reloading the tab now gets the browser's own prompt (the engines gate showing it).
  const unloadBlocked = () =>
    page.evaluate(() => {
      const e = new Event('beforeunload', { cancelable: true });
      dispatchEvent(e);
      return e.defaultPrevented;
    });
  expect(await unloadBlocked()).toBe(true);
  const asked: string[] = [];
  page.on('dialog', (d) => {
    asked.push(d.message());
    d.dismiss();
  });
  await page.getByRole('link', { name: /^Elsewhere/ }).click();
  await expect.poll(() => asked).toEqual(['This project has a change the browser hasn’t stored yet. Leave it anyway?']);
  await expect(page).toHaveURL(/\/$/);
  await release();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  expect(await unloadBlocked()).toBe(false);
  await page.reload();
  await expect(cards(page)).toHaveCount(1);
});

test('a Save as a project the browser refuses leaves every source here, and a retry moves them', async ({
  page,
  context,
  browserName,
}) => {
  await setUp(context, browserName);
  await start(page);
  await paste(page, '10.1353/cj.2011.0009');
  await paste(page, '10.1353/sor.2004.0067');
  await expect(cited(page)).toHaveCount(2);
  // First the browser won't create the new project's database.
  await page.evaluate(
    (quick) => {
      const open = IDBFactory.prototype.open;
      Object.assign(window, {
        unstubOpen: () => {
          IDBFactory.prototype.open = open;
        },
      });
      IDBFactory.prototype.open = function (this: IDBFactory, name: string, version?: number) {
        const r = open.call(this, name, version as number);
        if (name.startsWith('quotato:') && name !== quick)
          r.addEventListener('upgradeneeded', () => r.transaction?.abort());
        return r;
      };
    },
    await quickDb(page),
  );
  const sheet = await saveAsProject(page, 'Kept');
  await expect(sheet.getByRole('alert')).toContainText('your citations are still here');
  await expect.poll(() => projectDbs(page)).toBe(1);
  await page.evaluate(() => (window as unknown as { unstubOpen(): void }).unstubOpen());

  // Then every write to a project other than Quick cite aborts, as a full disk does.
  await page.evaluate(
    (quick) => {
      const add = IDBObjectStore.prototype.add;
      Object.assign(window, {
        unstub: () => {
          IDBObjectStore.prototype.add = add;
        },
      });
      IDBObjectStore.prototype.add = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['add']>) {
        const req = add.apply(this, args);
        const name = this.transaction.db.name;
        if (name.startsWith('quotato:') && name !== quick) this.transaction.abort();
        return req;
      };
    },
    await quickDb(page),
  );

  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet.getByRole('alert')).toContainText('your citations are still here');
  await expect(page).toHaveURL(/\/$/);
  await expect(cards(page)).toHaveCount(2);
  await expect.poll(() => projectDbs(page)).toBe(1); // the half-made project is gone

  await page.evaluate(() => (window as unknown as { unstub(): void }).unstub());
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kept');
  await page.getByRole('link', { name: /^Sources/ }).click();
  await expect(rows(page)).toHaveCount(2);
  await page.goto('/');
  await expect(page.getByRole('link', { name: /^Kept/ })).toBeVisible();
  await expect(cards(page)).toHaveCount(0);
});

test('moving to the new project while a save is pending keeps every source', async ({ page, context, browserName }) => {
  await setUp(context, browserName);
  await start(page);
  await paste(page, '10.1353/cj.2011.0009');
  await expect(cited(page)).toHaveCount(1);
  const quick = await quickDb(page);
  const release = await holdWrites(page);
  await paste(page, '10.1353/sor.2004.0067');
  await expect(page.getByText('Saving…')).toBeVisible();
  await saveAsProject(page, 'Moved');
  // The new project is committed, and Start waits on its own write before it lets go.
  // The new project's database exists only with its one committed row.
  await expect
    .poll(() =>
      page.evaluate(async (quick) => {
        const name = (await indexedDB.databases()).find(
          (d) => d.name?.startsWith('quotato:') && d.name !== quick,
        )?.name;
        if (!name) return 0;
        return new Promise<number>((resolve) => {
          indexedDB.open(name).onsuccess = (e) => {
            const db = (e.target as IDBOpenDBRequest).result;
            db.transaction('updates').objectStore('updates').count().onsuccess = (c) => {
              db.close();
              resolve((c.target as IDBRequest<number>).result);
            };
          };
        });
      }, quick),
    )
    .toBe(1);
  await expect(page.getByText('Saving…')).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await release();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Moved');
  await page.getByRole('link', { name: /^Sources/ }).click();
  await expect(rows(page)).toHaveCount(2);
  await page.goto('/');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await expect(cards(page)).toHaveCount(0);
});

test('a DOI pasted offline says so, and fills in once the browser is back online', async ({
  page,
  context,
  browserName,
}) => {
  await setUp(context, browserName);
  // Offline, a lookup fails as it would without a network (routed replies would still answer).
  let offline = false;
  await context.route(/^https:\/\//, (route) => (offline ? route.abort('internetdisconnected') : route.fallback()));
  await start(page);
  await paste(page, '10.1353/cj.2011.0009');
  await expect(cited(page)).toHaveCount(1);
  offline = true;
  await context.setOffline(true);
  await paste(page, '10.1353/gpq.2017.0046');
  const card = cards(page).first();
  await expect(card).toContainText('10.1353/gpq.2017.0046');
  await expect(card).toContainText('You’re offline. We’ll fill this in when you’re back.');
  await page.waitForTimeout(500);
  await expect(card.locator('[data-mode=entry]')).toHaveCount(0);
  offline = false;
  await context.setOffline(false);
  await expect(cited(page)).toHaveCount(2);
  await expect(cited(page).first()).toContainText('Berg, Donald J.');
});

test('a DOI still pending when the tab closed is looked up when Start opens again', async ({
  page,
  context,
  browserName,
}) => {
  // The first lookup answers only once its tab has reloaded, too late to land.
  let release = () => {};
  const held = new Promise<void>((r) => {
    release = r;
  });
  let calls = 0;
  await setUp(context, browserName, () => (calls++ === 0 ? held : Promise.resolve()));
  await start(page);
  await paste(page, '10.1353/cj.2011.0009');
  await expect(cards(page)).toContainText('Looking it up…');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  release();
  await expect(cited(page)).toContainText('Frost, Jennifer.');
});

test('a lookup still running when Start is left in the app runs again when Start comes back', async ({
  page,
  context,
  browserName,
}) => {
  let release = () => {};
  const held = new Promise<void>((r) => {
    release = r;
  });
  let calls = 0;
  await setUp(context, browserName, () => (calls++ === 0 ? held : Promise.resolve()));
  await start(page);
  await newProjectAndBack(page, 'Elsewhere');
  await paste(page, '10.1353/cj.2011.0009');
  await expect(cards(page)).toContainText('Looking it up…');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: /^Elsewhere/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Elsewhere');
  await page.goBack();
  await expect(cards(page)).toHaveCount(1);
  release();
  await expect(cited(page)).toContainText('Frost, Jennifer.');
});

test('a refused first write to Quick cite shows Not saved instead of Saved', async ({ page, context, browserName }) => {
  await setUp(context, browserName);
  // The first row is y-indexeddb's sync of the empty doc; the second is the new project's metadata.
  await page.addInitScript(() => {
    const add = IDBObjectStore.prototype.add;
    let rows = 0;
    IDBObjectStore.prototype.add = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['add']>) {
      const req = add.apply(this, args);
      if (++rows === 2) this.transaction.abort();
      return req;
    };
  });
  await page.goto('/');
  await expect(page.getByRole('alert').filter({ hasText: 'Not saved' })).toBeVisible();
  await expect(page.getByText('Saved', { exact: true })).toHaveCount(0);
});

test('a full localStorage leaves Open a backup and projects working, and Quick cite off', async ({
  page,
  context,
  browserName,
}) => {
  await setUp(context, browserName);
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
  });
  await page.goto('/');
  await expect(page.getByRole('alert').filter({ hasText: 'Quick cite can’t start' })).toBeVisible();
  await expect(box(page)).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Open a backup' })).toBeEnabled();
  await page.getByRole('button', { name: 'New project' }).click();
  await page.locator('dialog[open]').getByLabel('Project title').fill('Still works');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Still works');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible(); // the writer, though last opened wasn't stored
});

test('Not now hides the offer even when the browser can’t store the choice', async ({ page, context, browserName }) => {
  await setUp(context, browserName);
  await start(page);
  await paste(page, '10.1353/cj.2011.0009');
  await paste(page, '10.1353/sor.2004.0067');
  await expect(offer(page)).toBeVisible();
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
  });
  await offer(page).getByRole('button', { name: 'Not now' }).click();
  await expect(offer(page)).toHaveCount(0);
});

test('going back to Start from a project screen gives the page Start’s title', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Titles');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page.getByRole('link', { name: 'Bibliography' }).click();
  await expect(page).toHaveTitle('Bibliography · Quotato');
  await page.locator('.project button[aria-haspopup="menu"]').click();
  await page.getByRole('menuitem', { name: 'All projects' }).click();
  await expect(page).toHaveTitle('Quotato');
});
