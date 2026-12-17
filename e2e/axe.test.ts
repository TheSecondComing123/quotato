import { AxeBuilder } from '@axe-core/playwright';
import { type Browser, expect, type Locator, type Page, test } from '@playwright/test';
import { addByHand, attach, backUp, openSource, panel } from './sources';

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
  listSources(doc: Doc): { id: string }[];
  listQuestions(doc: Doc): { id: string }[];
  editAnnotation(doc: Doc, id: string): { save(doc: Doc, text: string): void };
  setBibliographyOptions(doc: Doc, o: object): void;
};
const JOULE = 'packages/fixtures/pdfs/arxiv-2410.24217-joule-expansion-quantum-gas.pdf';
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

// Sheets and menus fade in and out; axe would measure a half-faded colour. Only finite animations: a spinner never ends.
const settle = (page: Page) =>
  page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime))
        .map((a) => a.finished.catch(() => {})),
    ),
  );

// Each test collects its own violations: scan() the page and its frames (axe reaches into the reader's opaque-origin
// iframe too: a planted <img> without alt in it was reported), overlay() opens
// something, checks it is really up, scans it and checks Escape closes it.
function audit(page: Page) {
  const found: string[] = [];
  const scan = async (where: string) => {
    await settle(page);
    const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    for (const v of violations)
      for (const n of v.nodes)
        found.push(
          `${where}: ${v.id} (${v.impact}) ${n.target.join(' ')} :: ${n.failureSummary?.split('\n')[1]?.trim()}`,
        );
  };
  const overlay = async (where: string, surface: Locator, open: () => Promise<unknown>) => {
    await open();
    await expect(surface).toBeVisible();
    await scan(where);
    await page.keyboard.press('Escape');
    await expect(surface).toBeHidden();
  };
  return { scan, overlay, done: () => expect(found.join('\n')).toBe('') };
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

const projectMenu = (page: Page) => page.locator('.project button[aria-haspopup="menu"]');
const sheet = (page: Page, name?: string) => (name ? page.getByRole('dialog', { name }) : page.locator('dialog[open]'));
const where = (page: Page, id: string, screen: string) => page.goto(`/p/${screen}?id=${id}`);

type Group = (page: Page, id: string, a: ReturnType<typeof audit>, browser: Browser) => Promise<void>;
const groups: Record<string, Group> = {
  home: async (page, id, { scan, overlay }) => {
    await where(page, id, '');
    await saved(page);
    await scan('home');
    const main = page.getByRole('main');
    await overlay('home: add a question', sheet(page), () =>
      main.getByRole('button', { name: 'Add a question' }).click(),
    );
    await overlay('home: project menu', page.getByRole('menu'), () => projectMenu(page).click());
    await overlay('home: storage badge', sheet(page, 'Where this project is'), () =>
      page.locator('button[data-badge]').click(),
    );
    await overlay('home: working thesis', sheet(page, 'Your working thesis'), () =>
      main.getByRole('button', { name: 'Write a working thesis' }).click(),
    );
    await overlay('home: project settings', sheet(page, 'Project settings'), async () => {
      await projectMenu(page).click();
      await page.getByRole('menuitem', { name: 'Project settings' }).click();
    });
  },
  sources: async (page, id, { scan, overlay }) => {
    await where(page, id, 'sources/');
    await saved(page);
    await scan('sources');
    await openSource(page, 'The Salt Box');
    await attach(page, JOULE);
    await expect(panel(page).getByRole('link', { name: 'Read', exact: true })).toBeVisible();
    await scan('sources: a source with its PDF open');
    await overlay('sources: add a source', sheet(page), () => page.getByRole('button', { name: 'Add source' }).click());
  },
  notes: async (page, id, { scan, overlay }) => {
    await where(page, id, 'notes/');
    await saved(page);
    await scan('notes');
    const axis = (name: string) => page.getByRole('group', { name: 'Notes by' }).getByRole('button', { name });
    await axis('Sources').click();
    await expect(axis('Sources')).toHaveAttribute('aria-pressed', 'true');
    await scan('notes: by source');
    await page.locator('[data-source-row]').first().click();
    await expect(page.getByRole('heading', { level: 2, name: 'The Salt Box' })).toBeVisible();
    await scan('notes: one source');
    await axis('Questions').click();
    await expect(axis('Questions')).toHaveAttribute('aria-pressed', 'true');
    const card = page.locator('article[data-note]', { hasText: 'Quote 1 about salt.' });
    await overlay('notes: note actions menu', page.getByRole('menu'), () =>
      card.getByRole('button', { name: 'Note actions' }).click(),
    );
    await overlay('notes: your thinking', sheet(page, 'Your thinking'), async () => {
      await card.getByRole('button', { name: 'Note actions' }).click();
      await page.getByRole('menuitem', { name: /your thinking/ }).click();
    });
    // Past twelve notes it opens on the map; a question holds the rest.
    await page.evaluate(() => {
      const h = (window as unknown as { quotato: Hook }).quotato;
      h.session.write((doc) => {
        const [hale] = h.listSources(doc) as { id: string }[];
        const [q1] = h.listQuestions(doc) as { id: string }[];
        for (let i = 0; i < 12; i++)
          h.fileNote(
            doc,
            h.createNote(doc, {
              sourceId: (hale as { id: string }).id,
              evidence: { quote: `Filler ${i + 1}.`, selectors: [] },
            }),
            (q1 as { id: string }).id,
          );
      });
    });
    await saved(page);
    await expect(page.locator('[data-tile]')).toHaveCount(4);
    await scan('notes: the map');
    await page.locator('[data-tile]').nth(1).click();
    await expect(page.locator('article[data-note]').first()).toBeVisible();
    await scan('notes: one question');
    await page.locator('article[data-note]').first().getByRole('checkbox', { name: 'Select this note' }).check();
    await scan('notes: a note ticked');
  },
  'bibliography and print': async (page, id, { scan }) => {
    await where(page, id, 'bibliography/');
    await expect(page.locator('[data-entry]').first()).toBeVisible();
    await scan('bibliography');
    await where(page, id, 'print/');
    // Enabled once the list has loaded, not while it is still pending.
    await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeEnabled();
    await scan('print');
  },
  'backup and merge': async (page, id, { scan }, browser) => {
    await where(page, id, '');
    await saved(page);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      (async () => {
        await projectMenu(page).click();
        await page.getByRole('menuitem', { name: 'Download a copy' }).click();
      })(),
    ]);
    // Another browser opens the backup and adds a source, so the merge has something to add here.
    const other = await browser.newContext();
    const b = await other.newPage();
    await b.goto('/');
    const [chooser] = await Promise.all([
      b.waitForEvent('filechooser'),
      b.getByRole('button', { name: 'Open a backup' }).click(),
    ]);
    await chooser.setFiles((await download.path()) as string);
    await b.getByRole('link', { name: 'Salt' }).click();
    await b.getByRole('link', { name: /^Sources/ }).click();
    const form = await addByHand(b);
    await form.getByLabel('Title').fill('From the other browser');
    await form.getByRole('button', { name: 'Save source' }).click();
    await saved(b);
    await b.keyboard.press('Escape');
    const [second] = await Promise.all([b.waitForEvent('download'), backUp(b)]);
    const file = test.info().outputPath('other.quotato');
    await second.saveAs(file);
    await other.close();
    await page.locator('button[data-badge]').click();
    await sheet(page, 'Where this project is').locator('input[type=file]').setInputFiles(file);
    const backup = sheet(page, 'A backup of this project');
    await expect(backup).toBeVisible();
    await scan('backup of this project');
    await backup.getByRole('button', { name: 'Merge into this project' }).click();
    await expect(backup.getByRole('region', { name: 'Merging adds' })).toBeVisible();
    await scan('merge preview');
    await page.keyboard.press('Escape');
    await expect(backup).toBeHidden();
  },
  read: async (page, id, { scan }) => {
    await where(page, id, 'sources/');
    await saved(page);
    await openSource(page, 'The Salt Box');
    await attach(page, JOULE);
    await panel(page).getByRole('link', { name: 'Read', exact: true }).click();
    await expect(page.locator('iframe.reader-frame')).toBeVisible();
    await page.frameLocator('iframe.reader-frame').locator('.page[data-page="1"]').waitFor({ timeout: 30_000 });
    await scan('read');
  },
};

test.use({ actionTimeout: 15_000 });

for (const theme of ['light', 'dark', 'contrast'] as const) {
  const setUp = async (page: Page) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    if (theme === 'dark') await page.emulateMedia({ colorScheme: 'dark' });
    if (theme === 'contrast') await page.emulateMedia({ contrast: 'more' });
  };

  test(`${theme}: start, empty and with projects`, async ({ page }) => {
    await setUp(page);
    const a = audit(page);
    await page.goto('/');
    await saved(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await a.scan('start (empty)');
    await newProject(page);
    await page.goto('/');
    await saved(page);
    await a.scan('start (projects)');
    await a.done();
  });

  for (const [name, run] of Object.entries(groups)) {
    test(`${theme}: ${name}`, async ({ page, browser }) => {
      test.setTimeout(90_000);
      await setUp(page);
      const a = audit(page);
      const id = await newProject(page);
      await run(page, id, a, browser);
      await a.done();
    });
  }
}
