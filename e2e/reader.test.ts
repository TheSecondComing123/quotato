import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import {
  coverage,
  frameOf,
  matchesQuote,
  notes,
  openInReader,
  openMenu,
  openUnread,
  readerFrame,
  readerReady,
  saved,
  saveSelection,
  selectQuote,
} from './anchor';
import { addByHand, attach, openSource, panel, rows, select, setStyle } from './sources';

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
  // Decision 0016: the inline reader keeps no storage and no network, and its own stylesheet applies.
  expect(
    await frame.evaluate(() => {
      try {
        return localStorage.length;
      } catch {
        return 'blocked';
      }
    }),
  ).toBe('blocked');
  expect(
    await frame.evaluate(() =>
      fetch('data:,x').then(
        () => 'fetched',
        () => 'blocked',
      ),
    ),
  ).toBe('blocked');
  expect(await frame.evaluate(() => getComputedStyle(document.querySelector('.page canvas') as Element).display)).toBe(
    'block',
  );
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
  const side = page.getByRole('complementary', { name: 'Highlights' });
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
  await select(page, rows(page).first());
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
  const bar = page.getByRole('status').filter({ hasText: 'Highlighting is off: this is a different copy of the PDF.' });
  await bar.getByRole('button', { name: 'Why?' }).click();
  await expect(page.getByText('Reading still works.')).toBeVisible();
});

test('a text a little different from the stored one is mapped onto it: a capture keeps the stored words and draws over the live ones', async ({
  page,
}) => {
  await openInReader(page, JOULE);
  // As if this PDF.js no longer kept a running header the stored text has on page 1.
  const storedText = () =>
    page.evaluate(
      () =>
        new Promise<string[]>((resolve) => {
          const r = indexedDB.open('quotato-files');
          r.onsuccess = () => {
            const c = r.result.transaction('pagetext').objectStore('pagetext').openCursor();
            c.onsuccess = () => resolve((c.result as IDBCursorWithValue).value);
          };
        }),
    );
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const r = indexedDB.open('quotato-files');
        r.onsuccess = () => {
          const store = r.result.transaction('pagetext', 'readwrite').objectStore('pagetext');
          const c = store.openCursor();
          c.onsuccess = () => {
            const cur = c.result as IDBCursorWithValue;
            const v = cur.value as string[];
            cur.update([`Page 1\n${v[0]}`, ...v.slice(1)]).onsuccess = () => resolve();
          };
        };
      }),
  );
  await page.reload();
  expect(await readerReady(page)).toEqual({ pages: 6 });
  expect(await selectQuote(frameOf(page), 1, QUOTE)).toBe(true);
  const note = await saveSelection(page);
  expect(matchesQuote(note.quote, QUOTE)).toBe(true);
  const pos = (await selectorsOf(page, note.id)).find((x) => x.type === 'TextPositionSelector') as Sel & {
    start: number;
    end: number;
  };
  expect((await storedText())[0]?.slice(pos.start, pos.end)).toBe(note.quote);
  await saved(page);
  await page.reload();
  await readerReady(page);
  expect((await coverage(frameOf(page), 1, QUOTE, note.id)).cover).toBeGreaterThan(0.99);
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

test('all eight questions have a pen, a key in the selection menu, and a group in the rail', async ({ page }) => {
  await openInReader(page, JOULE);
  await page.evaluate(() => {
    type Doc = unknown;
    const h = (
      window as unknown as {
        quotato: { session: { write(fn: (doc: Doc) => void): void }; createQuestion(doc: Doc, text: string): string };
      }
    ).quotato;
    h.session.write((doc) => {
      for (let i = 1; i <= 8; i++) h.createQuestion(doc, `Question ${i}`);
    });
  });
  const colourOf = (id: string) =>
    page.evaluate((note) => {
      const q = (
        window as unknown as {
          quotato: {
            session: { doc: unknown };
            listNotes(doc: unknown, source: string): { id: string; primaryQuestionId?: string }[];
            listQuestions(doc: unknown): { id: string; colour: number }[];
          };
        }
      ).quotato;
      const source = new URL(location.href).searchParams.get('source') as string;
      const n = q.listNotes(q.session.doc, source).find((x) => x.id === note);
      return q.listQuestions(q.session.doc).find((x) => x.id === n?.primaryQuestionId)?.colour;
    }, id);

  // The pen menu: Ask each time, the eight questions, Unsorted.
  await page.getByRole('button', { name: /^Highlight into/ }).click();
  await expect(page.locator('.q-menu__item--chip')).toHaveCount(8);
  await page.keyboard.press('Escape');

  // The selection menu lays out all eight, and the number keys reach the last ones.
  expect(await selectQuote(frameOf(page), 1, QUOTE)).toBe(true);
  const before = new Set((await notes(page)).map((n) => n.id));
  const menu = await openMenu(page);
  await expect(menu.getByRole('menuitem', { name: /^Q\d$/ })).toHaveCount(8);
  await page.keyboard.press('6');
  let added: Awaited<ReturnType<typeof notes>> = [];
  await expect
    .poll(async () => {
      added = (await notes(page)).filter((n) => !before.has(n.id));
      return added.length;
    })
    .toBe(1);
  const note = added[0] as (typeof added)[number];
  expect(await colourOf(note.id)).toBe(6);
  await expect(readerFrame(page).locator(`.hl[data-note="${note.id}"]`).first()).toHaveAttribute('data-tone', 'q6');

  // The rail's second tab groups the file's notes by question.
  const side = page.getByRole('complementary', { name: 'Highlights' });
  await side.getByRole('tab', { name: /^All in this file/ }).click();
  await expect(side.getByRole('button', { name: /Q6/ })).toBeVisible();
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
  const p = await select(page, rows(page).first());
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
  const side = page.getByRole('complementary', { name: 'Highlights' });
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
  const side = page.getByRole('complementary', { name: 'Highlights' });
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
  listNotes(doc: unknown, sourceId: string): { evidence: { selectors: Sel[] } }[];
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
  expect(await selectQuote(frameOf(page), 1, 'Joule expansion')).toBe(true);
  const kept = await saveSelection(page);
  const original = await selectorsOf(page, note.id);
  // As extractor 0 would have stored them: the first five characters off, the second words this file lacks.
  const textHash = await page.evaluate(
    ({ id, gone, kept }) => {
      const q = (window as unknown as { quotato: Q }).quotato;
      const older = (n: string, f: (x: Sel) => Sel) =>
        q
          .readNote(q.session.doc, n)
          .evidence.selectors.map((x) => (x.type === 'PageSelector' ? { ...x, extractor: 0 } : f(x)));
      const shifted = older(id, (x) =>
        x.type === 'TextPositionSelector' ? { ...x, start: (x.start ?? 0) + 5, end: (x.end ?? 0) + 5 } : x,
      );
      const nowhere = (n: string) =>
        older(n, (x) =>
          x.type === 'TextQuoteSelector' ? { ...x, exact: 'words that are nowhere in this paper at all' } : x,
        );
      // The file's text as extractor 0 stored it, too.
      const url = new URL(location.href).searchParams;
      const source = url.get('source') as string;
      const [sha, ref] = Object.entries(q.readSource(q.session.doc, source).blobs)[0] as [string, Ref];
      q.session.write((doc) => {
        q.moveNote(doc, id, shifted);
        q.moveNote(doc, gone, nowhere(gone));
        q.moveNote(doc, kept, nowhere(kept));
        q.addBlobRef(doc, source, { ...ref, pageText: { extractor: 0, sha256: sha } });
      });
      return ref.pageText?.sha256;
    },
    { id: note.id, gone: gone.id, kept: kept.id },
  );
  await saved(page);
  await page.reload();
  await readerReady(page);
  const lost = page.getByRole('region', { name: '2 highlights couldn’t be placed' });
  await expect(lost.locator('blockquote')).toHaveText([
    `“${gone.quote}” p. ${gone.locator}`,
    `“${kept.quote}” p. ${kept.locator}`,
  ]);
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

  // Kept as a note: its quote and page stay, tied to no place in the file.
  await lost.getByRole('button', { name: 'Keep as a note' }).nth(1).click();
  await expect.poll(() => selectorsOf(page, kept.id)).toEqual([]);
  expect((await notes(page)).find((n) => n.id === kept.id)).toMatchObject({ quote: kept.quote, locator: kept.locator });
  // Found again by selecting its passage: it takes this extractor's place there and draws.
  const one = page.getByRole('region', { name: '1 highlight couldn’t be placed' });
  await one.getByRole('button', { name: 'Find it again' }).click();
  await expect(one.getByText('Select its passage on the page.')).toBeVisible();
  expect(await selectQuote(frameOf(page), 2, PAGE_2)).toBe(true);
  await page.locator('iframe.reader-frame').focus();
  await page.keyboard.press('Enter');
  await expect(one).toHaveCount(0);
  expect((await selectorsOf(page, gone.id)).find((x) => x.type === 'PageSelector')).toMatchObject({
    page: 2,
    extractor: 1,
  });
  expect((await coverage(frameOf(page), 2, PAGE_2, gone.id)).cover).toBeGreaterThan(0.9);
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

test('a locked PDF asks for its password, says when one is wrong, and opens without asking again', async ({ page }) => {
  await openUnread(page, 'packages/fixtures/pdfs/locked.pdf');
  const form = page.locator('form').filter({ hasText: 'This PDF is locked' });
  await form.getByLabel('PDF password').fill('nope');
  await form.getByRole('button', { name: 'Open' }).click();
  await expect(form.getByRole('alert')).toHaveText('That password didn’t open it.');
  await form.getByLabel('PDF password').fill('quotato');
  await form.getByRole('button', { name: 'Open' }).click();
  expect(await readerReady(page)).toEqual({ pages: 2 });
  // Kept for this tab's session: opened again, it isn't asked for.
  await page.getByRole('link', { name: /^Sources/ }).click();
  await rows(page).first().getByRole('link', { name: 'Read', exact: true }).click();
  expect(await readerReady(page)).toEqual({ pages: 2 });
  await expect(form).toHaveCount(0);
});

test('a file that won’t open says so, and another takes its place', async ({ page }) => {
  await openUnread(page, {
    name: 'broken.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7\nnot really'),
  });
  const card = page.getByRole('alert').filter({ hasText: 'This file won’t open' });
  await expect(card).toContainText('Your notes from it are safe.');
  const broken = new URL(page.url()).searchParams.get('file');
  await card.getByLabel('Replace file').setInputFiles(JOULE);
  await page.waitForURL((u) => !!u.searchParams.get('file') && u.searchParams.get('file') !== broken);
  expect(await readerReady(page)).toEqual({ pages: 6 });
  const files = await page.evaluate(() => {
    const q = (window as unknown as { quotato: Q }).quotato;
    return Object.keys(q.readSource(q.session.doc, new URL(location.href).searchParams.get('source') as string).blobs);
  });
  expect(files).toEqual([new URL(page.url()).searchParams.get('file')]);
});

test('a replacement for a file that won’t open takes its highlights, found again in its text', async ({ page }) => {
  await openInReader(page, JOULE);
  expect(await selectQuote(frameOf(page), 1, QUOTE)).toBe(true);
  const note = await saveSelection(page);
  await saved(page);
  // The stored copy goes bad: it no longer reads as a PDF.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const u = new URL(location.href).searchParams;
        const r = indexedDB.open('quotato-files');
        r.onsuccess = () => {
          const put = r.result
            .transaction('blobs', 'readwrite')
            .objectStore('blobs')
            .put(new TextEncoder().encode('%PDF-1.7\nnot really').buffer, `${u.get('id')}:${u.get('file')}`);
          put.onsuccess = () => resolve();
        };
      }),
  );
  const broken = new URL(page.url()).searchParams.get('file');
  const brokenUrl = page.url();
  await page.reload();
  const card = page.getByRole('alert').filter({ hasText: 'This file won’t open' });
  // A candidate that won't open either changes nothing: the note stays with the file it came from.
  await card.getByLabel('Replace file').setInputFiles({
    name: 'other.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7\nalso not really'),
  });
  await page.waitForURL((u) => u.searchParams.get('replaces') === broken);
  await expect(card).toBeVisible();
  const kept = await page.evaluate(
    ({ id, broken }) => {
      const q = (window as unknown as { quotato: Q }).quotato;
      const source = new URL(location.href).searchParams.get('source') as string;
      return [
        (q.readNote(q.session.doc, id).evidence as { blob?: string }).blob,
        broken in q.readSource(q.session.doc, source).blobs,
      ];
    },
    { id: note.id, broken },
  );
  expect(kept).toEqual([broken, true]);
  await page.goto(brokenUrl);
  // Another copy of the same paper: other bytes, the same text.
  const copy = Buffer.concat([readFileSync(JOULE), Buffer.from('\n% another copy\n')]);
  await card.getByLabel('Replace file').setInputFiles({ name: 'joule.pdf', mimeType: 'application/pdf', buffer: copy });
  await page.waitForURL((u) => !!u.searchParams.get('file') && u.searchParams.get('file') !== broken);
  expect(await readerReady(page)).toEqual({ pages: 6 });
  expect((await coverage(frameOf(page), 1, QUOTE, note.id)).cover).toBeGreaterThan(0.99);
  const file = new URL(page.url()).searchParams.get('file');
  const blob = await page.evaluate((id) => {
    const q = (window as unknown as { quotato: Q }).quotato;
    return (q.readNote(q.session.doc, id).evidence as { blob?: string }).blob;
  }, note.id);
  expect(blob).toBe(file);
});

// The open file's stored text for page 1, as a first reading of another copy would have stored it.
const rewriteStored = (page: Page, from: string, to: string) =>
  page.evaluate(
    ({ from, to }) =>
      new Promise<void>((resolve) => {
        const r = indexedDB.open('quotato-files');
        r.onsuccess = () => {
          const c = r.result.transaction('pagetext', 'readwrite').objectStore('pagetext').openCursor();
          c.onsuccess = () => {
            const cur = c.result as IDBCursorWithValue;
            const v = cur.value as string[];
            cur.update([(v[0] as string).replace(from, to), ...v.slice(1)]).onsuccess = () => resolve();
          };
        };
      }),
    { from, to },
  );

test('words that differ from the stored ones are neither captured nor drawn over, and Enter has nothing to save', async ({
  page,
}) => {
  await openInReader(page, JOULE);
  expect(await selectQuote(frameOf(page), 1, QUOTE)).toBe(true);
  const note = await saveSelection(page);
  // The copy first read here said "slowly" where this one says "freely", and the note took its words.
  await rewriteStored(page, 'freely', 'slowly');
  await page.evaluate((id) => {
    const q = (window as unknown as { quotato: Q }).quotato;
    const selectors = q
      .readNote(q.session.doc, id)
      .evidence.selectors.map((x) =>
        x.type === 'TextQuoteSelector' ? { ...x, exact: x.exact?.replace('freely', 'slowly') } : x,
      );
    q.session.write((doc) => q.moveNote(doc, id, selectors));
  }, note.id);
  await saved(page);
  await page.reload();
  expect(await readerReady(page)).toEqual({ pages: 6 });
  await expect(page.getByRole('region', { name: '1 highlight couldn’t be placed' })).toBeVisible();
  await expect(frameOf(page).locator(`.hl[data-note="${note.id}"]`)).toHaveCount(0);
  // A passage before the changed word, then one across it on the same page, with nothing scrolled between.
  expect(await selectQuote(frameOf(page), 1, 'In these experiments, a gas is initially confined')).toBe(true);
  const menu = await openMenu(page);
  expect(await selectQuote(frameOf(page), 1, QUOTE)).toBe(true);
  await expect(menu).toHaveCount(0);
  await page.locator('iframe.reader-frame').focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  await expect(menu).toHaveCount(0);
});

test('a scanned page says its text can’t be selected, and takes a typed quote with its page', async ({ page }) => {
  expect(await openInReader(page, 'packages/fixtures/pdfs/scanned-page.pdf')).toEqual({ pages: 2 });
  const bar = page.getByRole('status').filter({ hasText: 'This page is a picture, so text can’t be selected' });
  await expect(bar).toHaveCount(0); // the first page has text
  await page.getByRole('button', { name: 'Next page' }).click();
  await bar.getByRole('button', { name: 'Type a note' }).click();
  await page.getByLabel('The quote, as it reads on the page').fill('A grey square.');
  await page.getByRole('button', { name: 'Save note' }).click();
  await expect
    .poll(async () => (await notes(page)).map((n) => [n.quote, n.locator]))
    .toEqual([['A grey square.', '2']]);
  // Its page is kept apart from its printed number, so a confirmed numbering moves the number.
  const selectors = await page.evaluate(() => {
    const q = (window as unknown as { quotato: Q }).quotato;
    const source = new URL(location.href).searchParams.get('source') as string;
    return q.listNotes(q.session.doc, source).map((n) => n.evidence.selectors);
  });
  expect(selectors).toEqual([[{ type: 'PageSelector', page: 2, extractor: expect.any(Number) }]]);
  // A picture stays white in dark mode.
  await expect(frameOf(page).locator('.page[data-page="2"].white')).toHaveCount(1);
});

test('a page waits as paper with its label, and one that fails to draw says so in its place and draws on Try again', async ({
  page,
}) => {
  await openInReader(page, JOULE);
  const frame = frameOf(page);
  await expect(frame.locator('.page[data-page="5"] .lbl')).toHaveText('p. 5');
  type W = { restore: () => void };
  await frame.evaluate(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    (window as unknown as W).restore = () => {
      HTMLCanvasElement.prototype.getContext = get;
    };
    // biome-ignore lint/suspicious/noExplicitAny: stands in for the overloaded signature
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...a: any[]) {
      return this.closest('.page[data-page="5"]') ? null : get.apply(this, a as Parameters<typeof get>);
    } as typeof get;
  });
  const go = async (to: string) => {
    await page.getByLabel('Go to page').fill(to);
    await page.getByLabel('Go to page').press('Enter');
  };
  await go('pdf 5');
  const failed = frame.locator('.page[data-page="5"] .failed');
  await expect(failed).toContainText("This page didn't draw.");
  await frame.evaluate(() => (window as unknown as W).restore());
  await failed.getByRole('button', { name: 'Try again' }).click();
  await expect(frame.locator('.page[data-page="5"].drawn')).toHaveCount(1);
  await go('pdf 6');
  await expect(frame.locator('.page[data-page="6"].drawn')).toHaveCount(1);
});

test('a selection that runs past its page’s end stops there, and says so', async ({ page }) => {
  await openInReader(page, JOULE);
  const frame = frameOf(page);
  // The end of page 1 and the top of page 2 on screen, so both have their text.
  await frame.evaluate(() =>
    scrollTo(0, (document.querySelector('.page[data-page="2"]') as HTMLElement).offsetTop - 300),
  );
  await frame.waitForSelector('.page[data-page="2"] .textLayer span');
  await frame.evaluate(() => {
    const last = [...document.querySelectorAll('.page[data-page="1"] .textLayer span')].at(-3);
    const next = document.querySelector('.page[data-page="2"] .textLayer span');
    if (!last?.firstChild || !next?.firstChild) throw new Error('no text');
    getSelection()?.setBaseAndExtent(last.firstChild, 0, next.firstChild, 1);
  });
  await expect(page.getByRole('status').filter({ hasText: 'Stopped at the end of p. 1' })).toBeVisible();
});

test('a file opens fitted to the reading column’s width, and never past 100%', async ({ page }) => {
  // Narrow enough that the page must shrink to fit, with Read's sidebar collapsed to the rail.
  await page.setViewportSize({ width: 1100, height: 800 });
  await openInReader(page, JOULE);
  const fit = await frameOf(page).evaluate(() => {
    const p = document.querySelector('.page[data-page="1"]') as HTMLElement;
    return { page: p.getBoundingClientRect().right, frame: document.documentElement.clientWidth };
  });
  expect(fit.page).toBeLessThanOrEqual(fit.frame);
  const zoom = zoomButton(page);
  const shown = Number((await zoom.textContent())?.replace('%', ''));
  expect(shown).toBeLessThan(100);
  // From a fitted zoom, the steps go to the next ones on the scale.
  await zoom.click();
  await page.getByRole('menuitem', { name: 'Zoom in' }).click();
  await expect(zoom).toHaveText(`${[50, 75, 90, 100].find((z) => z > shown)}%`);

  await page.setViewportSize({ width: 1800, height: 900 });
  await page.reload();
  await readerReady(page);
  await expect(zoom).toHaveText('100%');
});

test('a page wider than the reading column fits it, below 50% when it must', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 800 });
  await openInReader(page, JOULE);
  const fit = await frameOf(page).evaluate(() => {
    const p = document.querySelector('.page[data-page="1"]') as HTMLElement;
    return { left: p.getBoundingClientRect().left, right: p.getBoundingClientRect().right, frame: innerWidth };
  });
  expect(fit.left).toBeGreaterThanOrEqual(0);
  expect(fit.right).toBeLessThanOrEqual(fit.frame);
});

// The zoom control in Read's toolbar: it shows the level and opens a menu to change it.
const zoomButton = (page: Page) => page.getByRole('button', { name: /^Zoom, \d+%$/ });

// Out to the last step, once the frame has drawn it: the button turns off before the pages resize. At 50% a page
// of this file is shorter than half the 1,400 px view.
async function zoomOutFully(page: Page) {
  const out = page.getByRole('menuitem', { name: 'Zoom out' });
  for (;;) {
    await zoomButton(page).click();
    if (await out.isDisabled()) break;
    await out.click();
  }
  await page.keyboard.press('Escape');
  await expect
    .poll(() =>
      frameOf(page).evaluate(
        () => (document.querySelector('.page[data-page="2"]') as HTMLElement).offsetHeight < innerHeight / 2,
      ),
    )
    .toBe(true);
}

test('going to a page short enough to leave the next one at the middle shows the page asked for', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1400 });
  await openInReader(page, JOULE);
  await zoomOutFully(page);
  await page.getByLabel('Go to page').fill('pdf 2');
  await page.getByLabel('Go to page').press('Enter');
  await expect(frameOf(page).locator('.page[data-page="2"]')).toBeInViewport();
  await page.getByLabel('Go to page').blur(); // while it's being typed in, the box keeps what was typed
  await page.waitForTimeout(500);
  await expect(page.getByLabel('Go to page')).toHaveValue('2');
});

test('a jump that has nowhere to scroll still shows the page asked for', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1400 });
  await openInReader(page, JOULE);
  await zoomOutFully(page);
  // At the end of the file, the last page is already as high as it can go.
  await frameOf(page).evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await expect(page.getByLabel('Go to page')).toHaveValue('5');
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByLabel('Go to page')).toHaveValue('6');
});

test('a highlight can be someone the source quotes: its card says who, its copy cites them through the source, and clearing them takes it back', async ({
  page,
  context,
  browserName,
}) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  expect(await openInReader(page, JOULE)).toEqual({ pages: 6 });
  expect(await selectQuote(frameOf(page), 1, QUOTE)).toBe(true);
  const note = await saveSelection(page);
  const card = page.getByRole('complementary', { name: 'Highlights' }).locator(`[data-note="${note.id}"]`);
  const who = async () => {
    await card.getByRole('button', { name: 'Note actions' }).click();
    await page.getByRole('menuitem', { name: 'Said by someone else…' }).click();
  };
  await who();
  await card.getByLabel('Their first name').fill('James Prescott');
  await card.getByLabel('Their last name').fill('Joule');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card.getByText('Said by James Prescott Joule')).toBeVisible();

  type W = { quotato: { lastCopy?: { text: string } } };
  await page.evaluate(() => {
    delete (window as unknown as W).quotato.lastCopy;
  });
  await card.getByRole('button', { name: 'Note actions' }).click();
  await page.getByRole('menuitem', { name: 'Copy with citation' }).click();
  await page.waitForFunction(() => (window as unknown as W).quotato.lastCopy);
  expect(await page.evaluate(() => (window as unknown as W).quotato.lastCopy?.text)).toMatch(
    /” \(James Prescott Joule qtd\. in .+ 1\)\.$/,
  );

  await who();
  await expect(card.getByLabel('Their last name')).toHaveValue('Joule');
  await card.getByLabel('Their first name').fill('');
  await card.getByLabel('Their last name').fill('');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card.getByText('Said by James Prescott Joule')).toHaveCount(0);
});

test('in Chicago the selection menu copies with a full or a short note', async ({ page, context, browserName }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Reading');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: /^Sources/ }).click();
  const form = await addByHand(page);
  await form.getByLabel('Title').fill('A source');
  await form.getByLabel('Year').fill('2012');
  await form.getByRole('button', { name: 'Save source' }).click();
  await setStyle(page, 'Chicago 17 notes');
  await attach(page, JOULE);
  await panel(page).getByRole('link', { name: 'Read', exact: true }).click();
  expect(await readerReady(page)).toEqual({ pages: 6 });
  type W = { quotato: { lastCopy?: { text: string } } };
  const copy = async (item: string) => {
    expect(await selectQuote(frameOf(page), 1, QUOTE)).toBe(true);
    await page.evaluate(() => {
      delete (window as unknown as W).quotato.lastCopy;
    });
    await (await openMenu(page)).getByRole('menuitem', { name: item }).click();
    await page.waitForFunction(() => (window as unknown as W).quotato.lastCopy);
    return page.evaluate(() => (window as unknown as W).quotato.lastCopy?.text);
  };
  expect(await copy('Copy with short note')).toMatch(/\n\nA Source, 1\.$/);
  expect(await copy('Copy with full note')).toMatch(/\n\nA Source \(2012\), 1\.$/);
});
