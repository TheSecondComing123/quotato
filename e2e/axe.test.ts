import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { attach, openSource, panel } from './sources';

// V10: zero axe violations at WCAG 2.2 AA on every screen and every sheet, menu and popover that matters, in the
// light, dark and contrast themes. A project with sources, a PDF, filed notes and a thesis, as a student has by
// week two.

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
const JOULE = 'packages/fixtures/pdfs/arxiv-2410.24217-joule-expansion-quantum-gas.pdf';
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const found: string[] = [];
async function scan(page: Page, where: string) {
  // Sheets and menus fade; axe would measure a half-faded colour.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  // The reader's frame is a separate sandboxed origin, so axe can't see inside it; the frame element is checked.
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  for (const v of violations)
    for (const n of v.nodes)
      found.push(
        `${where}: ${v.id} (${v.impact}) ${n.target.join(' ')} :: ${n.failureSummary?.split('\n')[1]?.trim()}`,
      );
}

const saved = (page: Page) => expect(page.getByText('Saved', { exact: true })).toBeVisible();

async function newProject(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Salt');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await saved(page);
  await page.evaluate(() => {
    const h = (window as unknown as { quotato: Hook }).quotato;
    h.session.write((doc) => {
      const hale = h.createSource(doc, {
        csl: { type: 'book', title: 'The Salt Box', author: [{ family: 'Hale' }], issued: { 'date-parts': [[2019]] } },
      });
      h.createSource(doc, { csl: { type: 'article-journal', title: 'Goiter and the State' } });
      const qs = ['Why did Michigan act first?', 'Who paid for it?', 'What changed?'].map((t) =>
        h.createQuestion(doc, t),
      );
      qs.forEach((q, i) => {
        const n = h.createNote(doc, {
          sourceId: hale,
          evidence: {
            quote: `Quote ${i + 1} about salt.`,
            selectors: [],
            locator: { label: 'page', value: `${i + 4}` },
          },
          thinking: { kind: 'idea', text: `Thought ${i + 1}.`, blind: false },
        });
        h.fileNote(doc, n, q);
      });
      h.createNote(doc, { sourceId: hale, evidence: { quote: 'An unsorted quote.', selectors: [] } });
      h.editAnnotation(doc, hale).save(doc, 'Hale traces the campaign.');
      h.setBibliographyOptions(doc, { annotated: true, split: true });
    });
  });
  await saved(page);
  return new URL(page.url()).searchParams.get('id') as string;
}

// Opens something, scans it, closes it.
async function overlay(page: Page, where: string, open: () => Promise<unknown>) {
  await open();
  await scan(page, where);
  await page.keyboard.press('Escape');
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
}

test.use({ actionTimeout: 15_000 });

for (const theme of ['light', 'dark', 'contrast'] as const) {
  test(`${theme}: no axe violations at WCAG 2.2 AA on any screen or overlay`, async ({ page }) => {
    test.setTimeout(240_000);
    found.length = 0;
    await page.setViewportSize({ width: 1366, height: 768 });
    if (theme === 'dark') await page.emulateMedia({ colorScheme: 'dark' });
    if (theme === 'contrast') await page.emulateMedia({ contrast: 'more' });

    await page.goto('/');
    await saved(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await scan(page, 'start (empty)');

    const id = await newProject(page);
    const at = async (path: string, ready: () => Promise<unknown>) => {
      await page.goto(`${path}?id=${id}`);
      await ready();
    };
    const p = (s: string) => `/p/${s}`;

    await page.goto('/');
    await saved(page);
    await scan(page, 'start (projects)');

    await at('/p/', () => saved(page));
    await scan(page, 'home');
    const main = page.getByRole('main');
    await overlay(page, 'home: add a question', () => main.getByRole('button', { name: 'Add a question' }).click());
    await overlay(page, 'home: project menu', () => page.locator('.project button[aria-haspopup="menu"]').click());
    await overlay(page, 'home: storage badge', () => page.locator('button[data-badge]').click());
    await overlay(page, 'home: working thesis', () =>
      main.getByRole('button', { name: 'Write a working thesis' }).click(),
    );

    await at(p('sources/'), () => saved(page));
    await scan(page, 'sources');
    await openSource(page, 'The Salt Box');
    await scan(page, 'sources: a source open');
    await attach(page, JOULE);
    await overlay(page, 'sources: add a source', () => page.getByRole('button', { name: 'Add source' }).click());

    await at(p('notes/'), () => saved(page));
    await scan(page, 'notes');
    await page.getByRole('button', { name: 'By source' }).click();
    await scan(page, 'notes: by source');
    await page.getByRole('button', { name: 'By question' }).click();
    const card = page.locator('article[data-note]', { hasText: 'Quote 1 about salt.' });
    await overlay(page, 'notes: note actions menu', () => card.getByRole('button', { name: 'Note actions' }).click());
    await overlay(page, 'notes: your thinking', async () => {
      await card.getByRole('button', { name: 'Note actions' }).click();
      await page.getByRole('menuitem', { name: /your thinking/ }).click();
    });

    await at(p('bibliography/'), () => expect(page.locator('[data-entry]').first()).toBeVisible());
    await scan(page, 'bibliography');

    await at(p('print/'), () => expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible());
    await scan(page, 'print');

    await at('/p/', () => saved(page));
    await overlay(page, 'home: project settings', async () => {
      await page.locator('.project button[aria-haspopup="menu"]').click();
      await page.getByRole('menuitem', { name: 'Project settings' }).click();
    });
    // A backup of this project offers merge, a copy, or nothing.
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      (async () => {
        await page.locator('.project button[aria-haspopup="menu"]').click();
        await page.getByRole('menuitem', { name: 'Download a copy' }).click();
      })(),
    ]);
    await page.locator('button[data-badge]').click();
    await page
      .getByRole('dialog', { name: 'Where this project is' })
      .locator('input[type=file]')
      .setInputFiles((await download.path()) as string);
    const sheet = page.getByRole('dialog', { name: 'A backup of this project' });
    await expect(sheet).toBeVisible();
    await scan(page, 'backup of this project');
    await sheet.getByRole('button', { name: 'Merge into this project' }).click();
    await scan(page, 'merge preview');
    await page.keyboard.press('Escape');

    await at(p('sources/'), () => saved(page));
    await openSource(page, 'The Salt Box');
    await panel(page).getByRole('link', { name: 'Read', exact: true }).click();
    await expect(page.locator('iframe.reader-frame')).toBeVisible();
    await page.frameLocator('iframe.reader-frame').locator('.page[data-page="1"]').waitFor({ timeout: 30_000 });
    await scan(page, 'read');

    expect(found.join('\n')).toBe('');
  });
}
