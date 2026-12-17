import { expect, type Page, test } from '@playwright/test';

// V8 step 8, Print (ui-plan.md, Print): questions, the notes under each with their pages, Unsorted last, then the
// annotated bibliography. Chromium saves the PDF and its text is read back; Firefox and WebKit render print media.

type Doc = unknown;
type Hook = {
  session: { write(fn: (doc: Doc) => void): void };
  createSource(doc: Doc, init: object): string;
  createNote(doc: Doc, init: object): string;
  createQuestion(doc: Doc, text: string): string;
  fileNote(doc: Doc, note: string, question: string): void;
  editAnnotation(doc: Doc, id: string): { save(doc: Doc, text: string): void };
  setBibliographyOptions(doc: Doc, o: object): void;
};

// A note longer than a page, numbered so a missing line shows, and a URL longer than a line with nowhere to break.
const LONG = Array.from({ length: 700 }, (_, i) => `w${i + 1}`).join(' ');
const LONG_URL = `https://example.org/${'archive'.repeat(40)}/goiter`;

async function project(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Salt');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.evaluate(
    ([words, long]) => {
      const h = (window as unknown as { quotato: Hook }).quotato;
      h.session.write((doc) => {
        const hale = h.createSource(doc, {
          csl: {
            type: 'book',
            title: 'The Salt Box',
            author: [{ family: 'Hale' }],
            issued: { 'date-parts': [[2019]] },
          },
        });
        const okafor = h.createSource(doc, {
          csl: { type: 'article-journal', title: 'Goiter and the State', author: [{ family: 'Okafor' }], URL: long },
        });
        const qs = [h.createQuestion(doc, 'Why did Michigan act first?'), h.createQuestion(doc, 'Who paid for it?')];
        for (let i = 1; i <= 12; i++) {
          const n = h.createNote(doc, {
            sourceId: i % 2 ? hale : okafor,
            evidence: {
              quote: `Quote number ${i} about salt.`,
              selectors: [],
              locator: { label: 'page', value: `${i + 40}` },
            },
            thinking: { kind: 'idea', text: `Thought number ${i}.`, blind: false },
          });
          h.fileNote(doc, n, qs[i % 2] as string);
        }
        h.fileNote(
          doc,
          h.createNote(doc, { sourceId: hale, evidence: { quote: words, selectors: [] } }),
          qs[0] as string,
        );
        h.createNote(doc, { sourceId: okafor, evidence: { quote: 'An unsorted quote.', selectors: [] } });
        h.editAnnotation(doc, hale).save(doc, 'Hale traces the iodized salt campaign.');
        h.editAnnotation(doc, okafor).save(doc, 'Okafor gives the goiter numbers.');
        h.setBibliographyOptions(doc, { annotated: true, split: false });
      });
    },
    [LONG, LONG_URL],
  );
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  // Through Bibliography's Export, as a student gets there.
  await page
    .getByRole('navigation')
    .getByRole('link', { name: /^Bibliography/ })
    .click();
  await page.getByRole('button', { name: 'Export' }).click();
  await page.getByRole('menuitem', { name: 'PDF, through Print' }).click();
  await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeEnabled();
  await expect(page.locator('[data-entry]')).toHaveCount(2);
}

const expected = [
  'Salt',
  'Q1: Why did Michigan act first?',
  'Q2: Who paid for it?',
  ...Array.from({ length: 12 }, (_, i) => [`Quote number ${i + 1} about salt.`, `Thought number ${i + 1}.`]).flat(),
  'Hale 2019, p. 41',
  'Okafor, p. 52',
  'Unsorted',
  'An unsorted quote.',
  'Annotated Bibliography',
  'The Salt Box',
  'Goiter and the State',
  'Hale traces the iodized salt campaign.',
  'Okafor gives the goiter numbers.',
  LONG,
];
// A PDF line break may fall anywhere in the URL.
const bare = (s: string) => s.replace(/\s+/g, '');
const flat = (s: string) => s.replace(/\s+/g, ' ');

test('Print holds every note with its page, Unsorted last, then the annotated bibliography', async ({
  page,
  browserName,
}) => {
  await project(page);
  const order = await page.locator('article h2 .q-group__label').allTextContents();
  expect(order).toEqual([
    'Questions',
    'Q1: Why did Michigan act first?',
    'Q2: Who paid for it?',
    'Unsorted',
    'Annotated Bibliography',
  ]);

  await page.emulateMedia({ media: 'print' });
  expect(await page.locator('article').evaluate((a) => a.scrollWidth <= a.clientWidth)).toBe(true);
  await page.emulateMedia({ media: null });
  if (browserName === 'chromium') {
    const pdf = await page.pdf({ preferCSSPageSize: true });
    const pdfjs = await import('../apps/reader/node_modules/pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await pdfjs.getDocument({ data: new Uint8Array(pdf) }).promise;
    // Each page's number, drawn in its foot, comes first in its text; set apart, the pages read as one.
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const items = (await (await doc.getPage(i)).getTextContent()).items as { str: string }[];
      const words = flat(items.map((t) => t.str).join(' '))
        .trim()
        .split(' ');
      expect(words[0], `page ${i}`).toBe(String(i));
      pages.push(words.slice(1).join(' '));
    }
    expect(doc.numPages).toBeGreaterThan(2);
    const all = pages.join(' ');
    for (const s of expected) expect(all, s.slice(0, 40)).toContain(flat(s));
    expect(all).not.toContain('Print or save as PDF');
    expect(bare(all)).toContain(LONG_URL.replace('https://', '')); // MLA drops the scheme
    // Letter, 8.5 × 11 in.
    const [, , w, h] = (await doc.getPage(1)).view;
    expect([Math.round(w), Math.round(h)]).toEqual([612, 792]);
    return;
  }
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeHidden();
  const text = flat((await page.locator('article').textContent()) ?? '');
  for (const s of expected) expect(text, s.slice(0, 40)).toContain(flat(s));
  // Nothing above the page cuts it short: every box holding it is as tall as what it holds.
  const clipped = await page.locator('article').evaluate((a) => {
    const out: string[] = [];
    for (let el: Element | null = a; el; el = el.parentElement)
      if (el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflowY !== 'visible')
        out.push(el.tagName + (el.className ? `.${el.className}` : ''));
    return out;
  });
  expect(clipped).toEqual([]);
});

test('an empty project has nothing to print', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Empty');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.goto(page.url().replace('/p/?', '/p/print/?'));
  await expect(page.getByText('Nothing to print yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeDisabled();
});

test('Print waits for the bibliography and says so on paper; a list that fails says so, with Try again', async ({
  page,
}) => {
  await project(page);
  const url = page.url();
  let release = () => {};
  const held = new Promise<void>((r) => {
    release = r;
  });
  await page.route('**/cite.worker*', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(url);
  const print = page.getByRole('button', { name: 'Print or save as PDF' });
  await expect(page.getByText('The bibliography is still being set.')).toBeVisible();
  await expect(print).toBeDisabled();
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByText('The bibliography is still being set.')).toBeVisible();
  await page.emulateMedia({ media: null });
  release();
  await expect(print).toBeEnabled();
  await expect(page.getByText('The bibliography is still being set.')).toHaveCount(0);
  await page.evaluate(() => {
    (window as unknown as { printed: boolean }).printed = false;
    window.print = () => {
      (window as unknown as { printed: boolean }).printed = true;
    };
  });
  await print.click();
  expect(await page.evaluate(() => (window as unknown as { printed: boolean }).printed)).toBe(true);

  await page.unroute('**/cite.worker*');
  await page.route('**/cite.worker*', (route) => route.abort());
  await page.goto(url);
  await expect(page.getByRole('alert')).toContainText('The bibliography couldn’t be set');
  await expect(print).toBeDisabled();
  await page.unroute('**/cite.worker*');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(print).toBeEnabled();
  await expect(page.locator('[data-entry]')).toHaveCount(2);
});

// Folded and part-drawn on screen, and whole on paper: a project past the largest tier draws its first notes under each
// question, and every note, in every section, once the media is print or the browser says it is printing.
test('a large project folds on screen and prints every note under every question, and the contents says how long it is', async ({
  page,
  browserName,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Large');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.evaluate(() => {
    const h = (window as unknown as { quotato: Hook }).quotato;
    h.session.write((doc) => {
      const hale = h.createSource(doc, {
        csl: { type: 'book', title: 'The Salt Box', author: [{ family: 'Hale' }], issued: { 'date-parts': [[2019]] } },
      });
      const qs = [h.createQuestion(doc, 'Why did Michigan act first?'), h.createQuestion(doc, 'Who paid for it?')];
      for (let i = 1; i <= 90; i++) {
        const n = h.createNote(doc, {
          sourceId: hale,
          evidence: { quote: `Quote number ${i} about salt.`, selectors: [] },
        });
        h.fileNote(doc, n, qs[i % 2] as string);
        if (i % 9 === 0) h.fileNote(doc, n, qs[(i + 1) % 2] as string); // under both questions
      }
    });
  });
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.goto(page.url().replace('/p/?', '/p/print/?'));

  const notes = page.locator('.note');
  const contents = page.getByRole('complementary', { name: 'What prints' });
  await expect(contents.getByText(/^About \d+ pages?$/)).toBeVisible();
  await expect(contents.getByText('2 questions, 100 notes and 1 bibliography entry print.')).toBeVisible();
  await expect(contents.getByRole('button', { name: '10 notes appear under more than one question' })).toBeVisible();
  // on screen: each question's first notes and a way to see the rest
  await expect(notes).toHaveCount(25);
  await expect(page.getByRole('button', { name: 'Show 25 more' })).toBeVisible();
  const height = await page.evaluate(() => document.documentElement.scrollHeight);

  // the contents opens a section that is folded, and a note filed twice can be found from its flag
  await contents.getByRole('button', { name: /Who paid for it/ }).click();
  await expect(page.getByRole('button', { name: /^Q2: Who paid for it/ })).toHaveAttribute('aria-expanded', 'true');
  await contents.getByRole('button', { name: '10 notes appear under more than one question' }).click();
  await expect(page.locator('.note[data-hit]')).toHaveCount(1);

  // on paper: every note, however the sections were folded, and nothing left to open
  await page.emulateMedia({ media: 'print' });
  await expect(notes).toHaveCount(100);
  await expect(page.getByRole('button', { name: /^Show \d+ more$/ })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeGreaterThan(height);
  if (browserName === 'chromium') {
    const pdf = await page.pdf({ preferCSSPageSize: true });
    const pdfjs = await import('../apps/reader/node_modules/pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await pdfjs.getDocument({ data: new Uint8Array(pdf) }).promise;
    let text = '';
    for (let i = 1; i <= doc.numPages; i++)
      text += ` ${((await (await doc.getPage(i)).getTextContent()).items as { str: string }[]).map((t) => t.str).join(' ')}`;
    for (const i of [1, 45, 90]) expect(flat(text)).toContain(`Quote number ${i} about salt.`);
    expect(doc.numPages).toBeGreaterThan(2);
  }
  await page.emulateMedia({ media: null });
  await expect(notes).not.toHaveCount(100);

  // the browser's own Print command draws everything too, and puts the folds back afterwards
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  await expect(notes).toHaveCount(100);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(notes).not.toHaveCount(100);
});

test('a project with only sources prints its bibliography and says there are no notes', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Sources');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.evaluate(() => {
    const h = (window as unknown as { quotato: Hook }).quotato;
    h.session.write((doc) => {
      h.createSource(doc, { csl: { type: 'book', title: 'The Salt Box', author: [{ family: 'Hale' }] } });
    });
  });
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.goto(page.url().replace('/p/?', '/p/print/?'));
  await expect(page.getByText('No notes yet, so only the bibliography prints.')).toBeVisible();
  await expect(page.locator('[data-entry]')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeEnabled();
});
