import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { dir, replay } from './replay';

const derived = JSON.parse(readFileSync('packages/fixtures/golden/derived.json', 'utf8')).cases as {
  id: string;
  recorded?: string;
  locator: { label: string; value: string };
  mla: { entry: string; inText: string };
  chicago: { noteFull: string; noteShort: string; bibliography: string };
}[];

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');

async function fresh(page: Page) {
  await page.goto('/');
  await page.evaluate(() => localStorage.removeItem('quotato:quick-cite'));
  await page.goto('/');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
}

const pasteBox = (page: Page) => page.getByLabel('Paste a DOI, ISBN or web address');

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
      await li.locator(`[data-copy=${mode}]`).click();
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
    await page.getByRole('group', { name: 'Style' }).getByRole('button', { name: 'Chicago 17 notes' }).click();
    await expect(li.locator('[data-mode=bibliography] .citation')).not.toBeEmpty();
    await check('bibliography', c.chicago.bibliography);
    await check('noteFull', c.chicago.noteFull, c.locator.value);
    await expect(li.locator('[data-copy=noteShort]')).toHaveText('Copied');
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
  await expect(page.getByText('You already have this one.')).toBeVisible();
});

test('a DOI nobody has fails and offers the form, filled in with the DOI', async ({ page }) => {
  await fresh(page);
  await pasteText(page, '10.9999/does.not.exist');
  const card = page.locator('li[data-source]');
  await expect(card.getByText('We couldn’t find this one')).toBeVisible();
  await card.getByRole('button', { name: 'Fill in by hand' }).click();
  await expect(page.locator('dialog[open]').getByLabel('DOI')).toHaveValue('10.9999/does.not.exist');
});

test('text that isn’t a DOI, ISBN or web address says so and offers the form', async ({ page }) => {
  await fresh(page);
  await pasteText(page, 'the great gatsby');
  await expect(page.getByRole('alert')).toHaveText("That doesn't look like a DOI, ISBN or web address.");
  await expect(page.locator('li[data-source]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Fill in by hand' }).click();
  await expect(page.locator('dialog[open]').getByLabel('Title')).toBeVisible();
});

test('a rich paste keeps the italics', async ({ page }) => {
  await fresh(page);
  await pasteText(page, '10.1353/cj.2011.0009');
  const li = page.locator('li[data-source]');
  await expect(li.locator('[data-mode=entry] .citation')).not.toBeEmpty();
  await li.locator('[data-copy=entry]').click();
  await expect(li.locator('[data-copy=entry]')).toHaveText('Copied');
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

test('paste to citation is under 150 ms (median and p95 over 20 runs)', { tag: '@timing' }, async ({ page }) => {
  const ms: number[] = [];
  for (let i = 0; i < 20; i++) {
    await fresh(page);
    ms.push(
      await page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const box = document.querySelector<HTMLInputElement>(
              'input[aria-label="Paste a DOI, ISBN or web address"]',
            );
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
