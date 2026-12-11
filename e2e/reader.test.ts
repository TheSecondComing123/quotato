import { expect, type Page, test } from '@playwright/test';
import {
  coverage,
  frameOf,
  matchesQuote,
  notes,
  openInReader,
  readerFrame,
  readerReady,
  saved,
  saveSelection,
  selectQuote,
} from './anchor';
import { attach, openSource, panel, rows } from './sources';

const JOULE = 'packages/fixtures/pdfs/arxiv-2410.24217-joule-expansion-quantum-gas.pdf';
const QUOTE =
  'In these experiments, a gas is initially confined to a part of a thermally insulated vessel and then allowed to freely expand and fill the entire volume without doing work on its surroundings.';

const PAGE_2 = 'Here T is the initial temperature, Tc the condensation temperature for the initial gas density';

test('select text, save notes with their printed page, and the highlight comes back after a reload', async ({
  page,
}) => {
  expect(await openInReader(page, JOULE)).toEqual({ pages: 6 });
  const frame = frameOf(page);
  expect(await frame.evaluate(() => self.origin)).toBe('null');
  expect(await selectQuote(frame, 1, QUOTE)).toBe(true);
  const note = await saveSelection(page);
  expect(note.page).toBe(1);
  expect(note.locator).toBe('1'); // the physical page, until the numbering is confirmed
  expect(matchesQuote(note.quote, QUOTE)).toBe(true);
  expect(note.quote).toContain('\n'); // canonical text keeps its line ends
  // A repeated selectionchange for the same selection doesn't bring the saved one back to Enter.
  await frame.evaluate(() => document.dispatchEvent(new Event('selectionchange')));
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu', { name: 'Save the selected text' })).toHaveCount(0);

  // Asked once per file, beside the newest note: its printed page. The note takes the confirmed number.
  const side = page.getByRole('complementary', { name: 'On this page' });
  await side.getByRole('button', { name: 'Change' }).click();
  await side.getByLabel('Printed page number').fill('0101');
  await side.getByLabel('Printed page number').press('Enter');
  await expect.poll(async () => (await notes(page)).find((n) => n.id === note.id)?.locator).toBe('101');
  await expect(side.getByRole('button', { name: 'Change' })).toHaveCount(0);

  // Not asked again; another physical page gets the same offset.
  expect(await selectQuote(frame, 2, PAGE_2)).toBe(true);
  const second = await saveSelection(page);
  expect([second.page, second.locator]).toEqual([2, '102']);

  await saved(page);
  await page.reload();
  expect(await readerReady(page)).toEqual({ pages: 6 });
  const { cover, excess } = await coverage(frameOf(page), 1, QUOTE, note.id);
  expect(cover).toBeGreaterThan(0.9);
  expect(excess).toBeLessThan(0.1);

  // Attaching the same file again keeps the confirmed offset.
  await page.getByRole('link', { name: /^Sources/ }).click();
  const input = page.getByLabel('Attach a PDF');
  await input.setInputFiles(JOULE);
  await expect(input).toHaveValue('');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  // The row's own Read, not the panel's (ui-plan.md: "the Read button on a source row").
  await rows(page).first().getByRole('link', { name: 'Read', exact: true }).click();
  expect(await readerReady(page)).toEqual({ pages: 6 });
  expect(await selectQuote(frameOf(page), 2, PAGE_2)).toBe(true);
  expect((await saveSelection(page)).locator).toBe('102');
  await expect(side.getByRole('button', { name: 'Change' })).toHaveCount(0);
});

test('a page scrolled far away gives back its canvas, and draws again on return', async ({ page }) => {
  await openInReader(page, JOULE);
  const frame = frameOf(page);
  await frame.waitForSelector('.page[data-page="1"] .textLayer span[role="presentation"]');
  await frame.evaluate(() => {
    (window as unknown as { first: HTMLCanvasElement }).first = document.querySelector(
      '.page[data-page="1"] canvas',
    ) as HTMLCanvasElement;
    document.querySelector('.page[data-page="6"]')?.scrollIntoView();
  });
  await expect
    .poll(() =>
      frame.evaluate(() => {
        const c = (window as unknown as { first: HTMLCanvasElement }).first;
        return [c.isConnected, c.width, c.height];
      }),
    )
    .toEqual([false, 0, 0]);
  await frame.evaluate(() => document.querySelector('.page[data-page="1"]')?.scrollIntoView());
  await frame.waitForSelector('.page[data-page="1"] .textLayer span[role="presentation"]');
  expect(await frame.locator('.page[data-page="1"] canvas').count()).toBe(1);
});

test('a second, read-only tab still draws saved highlights', async ({ page }) => {
  await openInReader(page, JOULE);
  expect(await selectQuote(frameOf(page), 1, QUOTE)).toBe(true);
  const note = await saveSelection(page);
  await saved(page);
  const second = await page.context().newPage();
  await second.goto(page.url());
  // `off` is set before the frame even exists, so wait for the highlight itself.
  await second
    .frameLocator('iframe.reader-frame')
    .locator(`.page[data-page="1"] .hl[data-note="${note.id}"]`)
    .first()
    .waitFor({ timeout: 30_000 });
  expect(await readerReady(second)).toEqual({ pages: 6, off: 'readOnly' });
});

test('losing the project to another tab turns capture off and keeps the open file and its highlights', async ({
  page,
}) => {
  await openInReader(page, JOULE);
  expect(await selectQuote(frameOf(page), 1, QUOTE)).toBe(true);
  const note = await saveSelection(page);
  await saved(page);
  await frameOf(page).evaluate(() => Object.assign(self, { sameFrame: true }));
  const second = await page.context().newPage();
  await second.goto(page.url());
  // Taking over reloads the page; until then its state is the read-only one.
  const reloaded = second.waitForEvent('load');
  await second.getByRole('button', { name: 'Use it here' }).click();
  await reloaded;
  expect(await readerReady(second)).toEqual({ pages: 6 });

  await expect(page.getByText('This project is open in another tab.')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { quotato: { state(): { off?: string } } }).quotato.state().off),
    )
    .toBe('readOnly');
  expect(await frameOf(page).evaluate(() => (self as unknown as { sameFrame?: boolean }).sameFrame)).toBe(true);
  await expect(readerFrame(page).locator(`.page[data-page="1"] .hl[data-note="${note.id}"]`).first()).toBeAttached();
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
  // The sidebar's backup badge is a status too.
  await expect(page.getByRole('status').filter({ hasText: 'reads differently' })).toBeVisible();
});

test('a highlight takes its primary question’s colour, and grey while unsorted', async ({ page }) => {
  await openInReader(page, JOULE);
  expect(await selectQuote(frameOf(page), 1, QUOTE)).toBe(true);
  const note = await saveSelection(page);
  const hl = readerFrame(page).locator(`.hl[data-note="${note.id}"]`).first();
  const fill = () => hl.evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect(hl).toHaveAttribute('data-tone', 'unsorted');
  expect(await fill()).toBe('rgb(227, 233, 233)');
  await page.evaluate((id) => {
    type Doc = unknown;
    const h = (
      window as unknown as {
        quotato: {
          session: { write(fn: (doc: Doc) => void): void };
          createQuestion(doc: Doc, text: string): string;
          fileNote(doc: Doc, note: string, question: string): void;
        };
      }
    ).quotato;
    h.session.write((doc) => {
      h.createQuestion(doc, 'First');
      h.fileNote(doc, id, h.createQuestion(doc, 'Second'));
    });
  }, note.id);
  await expect(hl).toHaveAttribute('data-tone', 'q2');
  expect(await fill()).toBe('rgb(207, 230, 247)');
});

test('a file removed and attached again gets its page text back for the backup', async ({ page }) => {
  await openInReader(page, JOULE);
  type W = { quotato: { session: { doc: { getMap(n: string): { toJSON(): Record<string, { blobs: object }> } } } } };
  const refs = () =>
    page.evaluate(() =>
      Object.values(
        Object.values((window as unknown as W).quotato.session.doc.getMap('sources').toJSON())[0]?.blobs ?? {},
      ),
    );
  await expect.poll(async () => (await refs())[0]).toHaveProperty('pageText');
  await page.goBack();
  const p = panel(page);
  await p.getByRole('button', { name: /^Remove / }).click();
  await expect.poll(async () => (await refs()).length).toBe(0);
  await attach(page, JOULE);
  expect((await refs())[0]).not.toHaveProperty('pageText');
  await p.getByRole('link', { name: 'Read', exact: true }).click();
  await readerReady(page);
  await expect.poll(async () => (await refs())[0]).toHaveProperty('pageText');
});

test('changing the page numbering fixes the citation of a note captured before', async ({
  page,
  context,
  browserName,
}) => {
  // Firefox and WebKit write to the clipboard on a click without a permission (and refuse these names).
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openInReader(page, JOULE);
  const frame = frameOf(page);
  expect(await selectQuote(frame, 1, QUOTE)).toBe(true);
  const first = await saveSelection(page); // the physical page, until confirmed
  expect(first.locator).toBe('1');

  expect(await selectQuote(frame, 2, PAGE_2)).toBe(true);
  const second = await saveSelection(page);
  // Confirmed from the newest note: the one taken before follows.
  const side = page.getByRole('complementary', { name: 'On this page' });
  await side.getByRole('button', { name: 'Change' }).click();
  await side.getByLabel('Printed page number').fill('12');
  await side.getByRole('button', { name: 'Save' }).click();
  await expect.poll(async () => (await notes(page)).find((n) => n.id === second.id)?.locator).toBe('12');
  await expect.poll(async () => (await notes(page)).find((n) => n.id === first.id)?.locator).toBe('11');

  await page.getByRole('link', { name: /^Sources/ }).click();
  type W = { quotato: { lastCopy?: { text: string } } };
  const note = (await openSource(page, 'A source')).locator(`li[data-note="${first.id}"]`);
  await expect(note).toContainText('Page 11');
  await note.getByRole('button').first().click();
  await page.waitForFunction(() => (window as unknown as W).quotato.lastCopy);
  expect(await page.evaluate(() => (window as unknown as W).quotato.lastCopy?.text)).toMatch(/\b11\)/);
});

test('a note captured with the keyboard alone, and focus back in the reader for the next', async ({ page }) => {
  await openInReader(page, JOULE);
  const inReader = () => page.evaluate(() => document.activeElement?.classList.contains('reader-frame'));
  for (let i = 0; i < 40 && !(await inReader()); i++) await page.keyboard.press('Tab');
  expect(await inReader()).toBe(true);

  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowRight');
  const frame = frameOf(page);
  const draft = (await frame.evaluate(() => getSelection()?.toString())) ?? '';
  expect(draft).toMatch(/^Joule expansion/); // the first line on screen, not the margin stamp
  // Extended and taken at once: Enter carries the selection as it is now, not the one before it.
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Enter'); // the selection menu, its first item focused
  await expect(page.getByRole('menuitem', { name: 'Unsorted' })).toBeFocused();
  const before = (await notes(page)).length;
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await notes(page)).length).toBe(before + 1);
  const [first] = (await notes(page)).slice(-1);
  expect(first?.page).toBe(1);
  expect(first?.quote.startsWith(draft.trim())).toBe(true);
  expect(first?.quote.length).toBeGreaterThan(draft.trim().length);
  expect(await inReader()).toBe(true);

  // The reader collapses the saved selection on the app's message, which keys pressed in the same instant
  // can overtake; a person can't type that fast. Scrolled on, the next selection starts on screen, not at
  // the last one's end.
  await expect.poll(() => frame.evaluate(() => getSelection()?.isCollapsed)).toBe(true);
  // Its scroll event lands a frame later and closes the menu, as a person's scrolling would.
  await frame.evaluate(
    () =>
      new Promise((done) => {
        addEventListener('scroll', done, { once: true });
        scrollBy(0, 400);
      }),
  );
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  expect(await frame.evaluate(() => scrollY)).toBeGreaterThanOrEqual(400); // no jump back to the old end
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Unsorted' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await notes(page)).length).toBe(before + 2);
  const [second] = (await notes(page)).slice(-1);
  expect(second?.quote).not.toBe(first?.quote);
  expect(await inReader()).toBe(true);
});

test('the page confirm suggests the PDF’s own printed label', async ({ page }) => {
  await openInReader(page, 'packages/fixtures/pdfs/page-labels-from-47.pdf');
  expect(await selectQuote(frameOf(page), 2, 'The second page carries on the same chapter')).toBe(true);
  const first = await saveSelection(page);
  expect(first.locator).toBe('48'); // the PDF's own label, until confirmed
  const side = page.getByRole('complementary', { name: 'On this page' });
  await side.getByRole('button', { name: 'Yes, p. 48' }).click();
  await expect(side.getByRole('button', { name: 'Change' })).toHaveCount(0);
  expect((await notes(page)).find((n) => n.id === first.id)?.locator).toBe('48');

  expect(await selectQuote(frameOf(page), 3, 'The third page ends the chapter, printed as')).toBe(true);
  expect((await saveSelection(page)).locator).toBe('49');
});

// The layout's test hook, as this test drives it.
type Sel = { type: string; start?: number; end?: number; exact?: string };
type Ref = { pageText?: { extractor: number; sha256: string } };
type Q = {
  session: { doc: unknown; write(f: (doc: unknown) => void): void };
  readSource(doc: unknown, id: string): { blobs: Record<string, Ref> };
  addBlobRef(doc: unknown, id: string, ref: Ref): void;
  readNote(doc: unknown, id: string): { evidence: { selectors: Sel[] } };
  moveNote(doc: unknown, id: string, selectors: Sel[]): void;
};
const selectorsOf = (page: Page, id: string) =>
  page.evaluate((id) => {
    const q = (window as unknown as { quotato: Q }).quotato;
    return q.readNote(q.session.doc, id).evidence.selectors;
  }, id);

test('a note stored by an older extractor is found again, drawn over its words and kept there; one that can’t be found keeps its quote', async ({
  page,
}) => {
  await openInReader(page, JOULE);
  expect(await selectQuote(frameOf(page), 1, QUOTE)).toBe(true);
  const note = await saveSelection(page);
  expect(await selectQuote(frameOf(page), 2, PAGE_2)).toBe(true);
  const gone = await saveSelection(page);
  const original = await selectorsOf(page, note.id);
  // As extractor 0 would have stored them: the first five characters off, the second words this file lacks.
  const textHash = await page.evaluate(
    ({ id, gone }) => {
      const q = (window as unknown as { quotato: Q }).quotato;
      const older = (n: string, f: (x: Sel) => Sel) =>
        q
          .readNote(q.session.doc, n)
          .evidence.selectors.map((x) => (x.type === 'PageSelector' ? { ...x, extractor: 0 } : f(x)));
      const shifted = older(id, (x) =>
        x.type === 'TextPositionSelector' ? { ...x, start: (x.start ?? 0) + 5, end: (x.end ?? 0) + 5 } : x,
      );
      const missing = older(gone, (x) =>
        x.type === 'TextQuoteSelector' ? { ...x, exact: 'words that are nowhere in this paper at all' } : x,
      );
      // The file's text as extractor 0 stored it, too.
      const url = new URL(location.href).searchParams;
      const source = url.get('source') as string;
      const [sha, ref] = Object.entries(q.readSource(q.session.doc, source).blobs)[0] as [string, Ref];
      q.session.write((doc) => {
        q.moveNote(doc, id, shifted);
        q.moveNote(doc, gone, missing);
        q.addBlobRef(doc, source, { ...ref, pageText: { extractor: 0, sha256: sha } });
      });
      return ref.pageText?.sha256;
    },
    { id: note.id, gone: gone.id },
  );
  await saved(page);
  await page.reload();
  await readerReady(page);
  const status = page.getByRole('status').filter({ hasText: 'Can’t find this note’s passage in this file anymore.' });
  await expect(status).toBeVisible();
  await expect(status.getByRole('listitem')).toHaveText([`p. ${gone.locator}: ${gone.quote}`]);
  // Drawn over its words, and stored back where capture put it.
  expect(await coverage(frameOf(page), 1, QUOTE, note.id)).toMatchObject({ cover: 1 });
  await expect.poll(() => selectorsOf(page, note.id)).toEqual(original);
  // The file's reference names this extractor's text again, which a backup carries for those selectors.
  // The hash of this extractor's stored text, which the backup looks up, not the file's.
  const text = () =>
    page.evaluate(() => {
      const q = (window as unknown as { quotato: Q }).quotato;
      const source = new URL(location.href).searchParams.get('source') as string;
      return Object.values(q.readSource(q.session.doc, source).blobs)[0]?.pageText;
    });
  expect(textHash).toMatch(/^[0-9a-f]{64}$/);
  await expect.poll(text).toEqual({ extractor: 1, sha256: textHash });
  expect((await notes(page)).find((n) => n.id === gone.id)?.quote).toBe(gone.quote);
});

test('a tab on an older extractor leaves a newer one’s notes and text as they are', async ({ page }) => {
  await openInReader(page, JOULE);
  expect(await selectQuote(frameOf(page), 1, QUOTE)).toBe(true);
  const note = await saveSelection(page);
  // As extractor 2 would store them: positions this text doesn't match, and its own text's hash.
  const newer = await page.evaluate((id) => {
    const q = (window as unknown as { quotato: Q }).quotato;
    const selectors = q
      .readNote(q.session.doc, id)
      .evidence.selectors.map((x) =>
        x.type === 'PageSelector'
          ? { ...x, extractor: 2 }
          : x.type === 'TextPositionSelector'
            ? { ...x, start: (x.start ?? 0) + 5, end: (x.end ?? 0) + 5 }
            : x,
      );
    const source = new URL(location.href).searchParams.get('source') as string;
    const ref = Object.values(q.readSource(q.session.doc, source).blobs)[0] as Ref;
    const pageText = { extractor: 2, sha256: 'f'.repeat(64) };
    q.session.write((doc) => {
      q.moveNote(doc, id, selectors);
      q.addBlobRef(doc, source, { ...ref, pageText });
    });
    return { selectors, pageText };
  }, note.id);
  await saved(page);
  await page.reload();
  await readerReady(page);
  const text = await page.evaluate(() => {
    const q = (window as unknown as { quotato: Q }).quotato;
    const source = new URL(location.href).searchParams.get('source') as string;
    return Object.values(q.readSource(q.session.doc, source).blobs)[0]?.pageText;
  });
  expect(text).toEqual(newer.pageText);
  expect(await selectorsOf(page, note.id)).toEqual(newer.selectors);
});
