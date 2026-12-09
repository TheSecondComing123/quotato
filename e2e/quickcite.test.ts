import { readdirSync, readFileSync } from 'node:fs';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';

type Recording = { id: string; requests: { url: string; status: number; contentType: string; body: string | null }[] };
const dir = 'packages/fixtures/recorded';
const recordings: Recording[] = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')));
const derived = JSON.parse(readFileSync('packages/fixtures/golden/derived.json', 'utf8')).cases as {
  id: string;
  recorded?: string;
  locator: { label: string; value: string };
  mla: { entry: string; inText: string };
  chicago: { noteFull: string; noteShort: string; bibliography: string };
}[];

// Replays recorded lookups; the recordings carry no mailto, so the query string is ignored.
const key = (u: string) => {
  const url = new URL(u);
  return `${url.origin}${decodeURIComponent(url.pathname)}`;
};
// A recorded redirect has no Location; its target is the next request in the same chain.
const replies = new Map(
  recordings.flatMap((r) =>
    r.requests.map(
      (q, i) =>
        [
          key(q.url),
          { ...q, location: q.status >= 300 && q.status < 400 ? r.requests[i + 1]?.url : undefined },
        ] as const,
    ),
  ),
);
const LOOKUP_HOSTS =
  /^https:\/\/(api\.crossref\.org|doi\.org|data\.crosscite\.org|data\.medra\.org|openlibrary\.org)\//;

async function replay(context: BrowserContext) {
  await context.route(LOOKUP_HOSTS, (route) => {
    const hit = replies.get(key(route.request().url()));
    return hit
      ? route.fulfill({
          status: hit.status,
          contentType: hit.contentType,
          body: hit.body ?? '',
          headers: { 'access-control-allow-origin': '*', ...(hit.location ? { location: hit.location } : {}) },
        })
      : route.fulfill({ status: 404, body: 'not found' });
  });
}

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');

async function fresh(page: Page) {
  await page.goto('/cite');
  await page.evaluate(() => localStorage.removeItem('quotato:quick-cite'));
  await page.goto('/cite');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
}

const pasteBox = (page: Page) => page.getByLabel('Paste a DOI or ISBN');

async function pasteText(page: Page, value: string) {
  await pasteBox(page).fill(value);
  await pasteBox(page).press('Enter');
}

test.beforeEach(async ({ context }) => {
  await replay(context);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
});

for (const c of derived.filter((c) => c.recorded)) {
  test(`${c.id}: paste, look up, render and copy every mode`, async ({ page }) => {
    // Golden error, not an app bug: Crossref sends the subtitle "A Documentary Reader", the golden's own
    // rule N3 joins it, and the book's title has it; the frozen golden left it out. Kept failing until the
    // golden is re-frozen on purpose.
    test.fail(c.id === 'rec-kirk-editor-only', 'golden omits the subtitle that rule N3 adds');
    const identifier: string = JSON.parse(readFileSync(`${dir}/${c.recorded}`, 'utf8')).id;
    await fresh(page);
    await pasteText(page, identifier);
    const li = page.locator('li[data-source]');
    await expect(li.locator('[data-mode=entry] .citation')).not.toBeEmpty();

    const copied = async (mode: string, page_: string) => {
      await li.getByLabel('Page').fill(page_);
      type W = { quotato: { lastCopy?: { html: string; text: string } } };
      await page.evaluate(() => {
        delete (window as unknown as W).quotato.lastCopy;
      });
      await li.locator(`[data-mode=${mode}] button`).click();
      // Copying a full note flips the toggle to Short, so wait on the copied bytes, not the button label.
      await page.waitForFunction(() => (window as unknown as W).quotato.lastCopy);
      return page.evaluate(() => (window as unknown as W).quotato.lastCopy as { html: string; text: string });
    };
    const check = async (mode: string, golden: string, locator = '') => {
      const got = await copied(mode, locator);
      expect(got.html, `${mode} html`).toBe(golden);
      expect(got.text, `${mode} text`).toBe(text(golden));
    };

    await check('entry', c.mla.entry);
    await check('intext', c.mla.inText, c.locator.value);
    await page.getByLabel('Style').selectOption('chicago-17-notes');
    await expect(li.locator('[data-mode=noteFull] .citation')).not.toBeEmpty();
    await check('bibliography', c.chicago.bibliography);
    await check('noteFull', c.chicago.noteFull, c.locator.value);
    // After the first copy the note defaults to Short.
    await check('noteShort', c.chicago.noteShort, c.locator.value);
  });
}

test('the same DOI pasted twice opens the existing source', async ({ page }) => {
  await fresh(page);
  await pasteText(page, '10.1353/cj.2011.0009');
  await expect(page.locator('li[data-source] [data-mode=entry] .citation')).not.toBeEmpty();
  await pasteText(page, 'https://doi.org/10.1353/CJ.2011.0009');
  await expect(page.locator('li[data-source]')).toHaveCount(1);
  await expect(page.getByText('Already here')).toBeVisible();
});

test('an offline paste stays pending and fills in when the browser comes back online', async ({ page, context }) => {
  await fresh(page);
  await context.setOffline(true);
  await pasteText(page, '10.1353/gpq.2017.0046');
  await expect(page.getByText('Looking up 10.1353/gpq.2017.0046…')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByText('Looking up 10.1353/gpq.2017.0046…')).toBeVisible();
  await context.setOffline(false);
  await expect(page.locator('li[data-source] [data-mode=entry] .citation')).not.toBeEmpty();
});

test('a DOI nobody has fails and offers the manual form', async ({ page }) => {
  await fresh(page);
  await pasteText(page, '10.9999/does.not.exist');
  await expect(page.getByText("Couldn't find 10.9999/does.not.exist.")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit manually' })).toBeVisible();
});

test('a rich paste keeps the italics', async ({ page }) => {
  await fresh(page);
  await pasteText(page, '10.1353/cj.2011.0009');
  const li = page.locator('li[data-source]');
  await expect(li.locator('[data-mode=entry] .citation')).not.toBeEmpty();
  await li.locator('[data-mode=entry] button').click();
  await expect(li.locator('[data-mode=entry] button')).toHaveText('Copied');
  await page.evaluate(() => {
    const d = document.createElement('div');
    d.contentEditable = 'true';
    d.id = 'target';
    document.body.append(d);
    d.focus();
  });
  await page.keyboard.press('ControlOrMeta+V');
  await expect(page.locator('#target i')).toHaveText('Cinema Journal');
});

test('paste to citation is under 150 ms (median and p95 over 20 runs)', async ({ page }) => {
  const ms: number[] = [];
  for (let i = 0; i < 20; i++) {
    await fresh(page);
    ms.push(
      await page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const box = document.querySelector<HTMLInputElement>('input[aria-label="Paste a DOI or ISBN"]');
            if (!box) throw new Error('no paste box');
            const t0 = performance.now();
            new MutationObserver((_, obs) => {
              if (document.querySelector('[data-mode=entry] .citation')?.textContent) {
                obs.disconnect();
                resolve(performance.now() - t0);
              }
            }).observe(document.body, { subtree: true, childList: true, characterData: true });
            const data = new DataTransfer();
            data.setData('text/plain', '10.1353/cj.2011.0009');
            box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
          }),
      ),
    );
  }
  ms.sort((a, b) => a - b);
  const median = ((ms[9] as number) + (ms[10] as number)) / 2;
  const p95 = ms[18] as number;
  console.log(
    `paste to citation: median ${median.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, all ${ms.map((m) => m.toFixed(0)).join(' ')}`,
  );
  expect(median).toBeLessThan(150);
  expect(p95).toBeLessThan(150);
});
