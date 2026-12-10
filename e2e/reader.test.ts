import { expect, test } from '@playwright/test';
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

const JOULE = 'packages/fixtures/pdfs/arxiv-2410.24217-joule-expansion-quantum-gas.pdf';
const QUOTE =
  'In these experiments, a gas is initially confined to a part of a thermally insulated vessel and then allowed to freely expand and fill the entire volume without doing work on its surroundings.';

test('select text, save a note with its page, and the highlight comes back after a reload', async ({ page }) => {
  expect(await openInReader(page, JOULE)).toEqual({ pages: 6 });
  const frame = frameOf(page);
  expect(await frame.evaluate(() => self.origin)).toBe('null');
  expect(await selectQuote(frame, 1, QUOTE)).toBe(true);
  // Asked once per file: the printed page, prefilled with the physical page.
  await expect(page.getByLabel('Printed page number')).toHaveValue('1');
  const note = await saveSelection(page, 0);
  expect(note.page).toBe(1);
  expect(note.locator).toBe('1');
  expect(matchesQuote(note.quote, QUOTE)).toBe(true);
  expect(note.quote).toContain('\n'); // canonical text keeps its line ends

  // Once confirmed, the printed page isn't asked again.
  expect(await selectQuote(frame, 1, 'Our setup allows studies of Joule expansion for any interaction strength')).toBe(
    true,
  );
  await expect(page.getByRole('region', { name: 'Selected text' }).locator('blockquote')).toBeVisible();
  await expect(page.getByLabel('Printed page number')).toHaveCount(0);

  await saved(page);
  await page.reload();
  expect(await readerReady(page)).toEqual({ pages: 6 });
  expect(await coverage(frameOf(page), 1, QUOTE, note.id)).toBeGreaterThan(0.9);
});

test('a changed text after the first open turns capture off for that file', async ({ page }) => {
  await openInReader(page, JOULE);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const r = indexedDB.open('quotato-files');
        r.onsuccess = () => {
          const store = r.result.transaction('pagetext', 'readwrite').objectStore('pagetext');
          const c = store.openCursor();
          c.onsuccess = () => {
            const cur = c.result;
            if (!cur) return resolve();
            cur.update(['tampered', ...(cur.value as string[]).slice(1)]);
            cur.continue();
          };
        };
      }),
  );
  await page.reload();
  expect(await readerReady(page)).toEqual({ off: 'changed' });
  await expect(page.getByRole('status')).toContainText('reads differently');
});
