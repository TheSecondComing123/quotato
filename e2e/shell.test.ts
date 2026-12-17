import { expect, type Page, test } from '@playwright/test';
import { openInReader, readerReady } from './anchor';
import { replay } from './replay';
import { backUp } from './sources';

// V0 exit (v1 plan): every route's empty state, routes that survive a reload on a plain static host, a note
// filed under a question surviving reload and restore, and the R9 banner. In all three engines.

const JOULE = 'packages/fixtures/pdfs/arxiv-2410.24217-joule-expansion-quantum-gas.pdf';
const QUESTION = 'Why did salt get iodized?';

type Doc = unknown;
type Hook = {
  session: { write(fn: (doc: Doc) => void): void };
  createSource(doc: Doc, init: object): string;
  createNote(doc: Doc, init: object): string;
  listQuestions(doc: Doc): { id: string }[];
  createQuestion(doc: Doc, text: string): string;
  fileNote(doc: Doc, note: string, question: string): void;
  setSourceFields(doc: Doc, id: string, fields: object): void;
  listSources(doc: Doc): { id: string }[];
  addBlobRef(doc: Doc, source: string, ref: object): void;
  setBibliographyOptions(doc: Doc, options: object): void;
  editAnnotation(doc: Doc, source: string): { save(doc: Doc, text: string): void };
};

async function newProject(page: Page, title: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill(title);
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
}

// An open sheet: one that just closed is still fading out, Playwright counts it as visible, and the main column's
// and the sidebar's sheets share a name. close() drops [open] at once.
const field = (page: Page, sheet: string) =>
  page
    .locator('dialog[open]')
    .filter({ has: page.getByRole('heading', { name: sheet }) })
    .getByRole('textbox', { name: 'Question' });
const sidebar = (page: Page) => page.getByRole('navigation');
const go = (page: Page, link: RegExp) => sidebar(page).getByRole('link', { name: link }).click();

test('every project route shows its empty state', async ({ page }) => {
  await newProject(page, 'Empty');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Empty');
  await expect(page.getByText('Write the questions your paper answers', { exact: true })).toBeVisible();
  for (const [link, words] of [
    ['Sources', 'No sources yet.'],
    ['Notes', 'Highlights you make while reading land here.'],
    ['Bibliography', 'Your bibliography fills in as you add sources.'],
  ] as const) {
    await go(page, new RegExp(`^${link}`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(link);
    await expect(page.getByText(words)).toBeVisible();
  }
  const id = new URL(page.url()).searchParams.get('id');
  await page.goto(`/p/read/?id=${id}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Pick a file to read from Sources.');
  await page.goto(`/p/print/?id=${id}`);
  await expect(page.getByText('Nothing to print yet.')).toBeVisible();
  await expect(sidebar(page)).toHaveCount(0);
});

// V8 (ui-plan.md, Project home): a new project's Next up asks for its questions and first source, then
// points at what's left, three at most.
test('Home: Next up takes a new project from its questions to its first source, then to what is left', async ({
  page,
  context,
}) => {
  await replay(context);
  await newProject(page, 'Next');
  const main = page.getByRole('main');
  const next = main.getByRole('region', { name: 'Next up' });
  await expect(next.getByText('Write the questions your paper answers', { exact: true })).toBeVisible();
  await expect(next.getByText('Add your first source', { exact: true })).toBeVisible();

  await next.getByRole('textbox', { name: 'Question 1' }).fill('Why did the boycott last?');
  await next.getByRole('textbox', { name: 'Question 3' }).fill('What changed after?');
  await next.getByRole('button', { name: 'Save questions' }).click();
  const questions = main.getByRole('region', { name: 'Questions' }).getByRole('listitem');
  await expect(questions).toHaveCount(2);
  await expect(next.getByText('Write the questions your paper answers', { exact: true })).toHaveCount(0);

  // The box hands the paste to Sources, which looks it up as its own.
  const box = next.getByRole('textbox', { name: 'Paste a DOI, ISBN or web address' });
  await box.fill('10.1353/cj.2011.0009');
  await box.press('Enter');
  await expect(page).toHaveURL(/\/p\/sources\//);
  await expect(page.locator('li[data-source]')).toHaveCount(1);

  await sidebar(page).getByRole('link', { name: 'Home' }).click();
  await expect(next.getByText('Your source has no file yet')).toBeVisible();
  await page.evaluate(() => {
    const h = (window as unknown as { quotato: Hook }).quotato;
    h.session.write((doc) => {
      const [q] = h.listQuestions(doc);
      const [s] = h.listSources(doc);
      if (!q || !s) throw new Error('no question or source');
      h.setSourceFields(doc, s.id, { role: 'primary' });
      h.fileNote(
        doc,
        h.createNote(doc, {
          sourceId: s.id,
          evidence: { quote: 'Filed', selectors: [], locator: { label: 'page', value: '4' } },
        }),
        q.id,
      );
      h.createNote(doc, {
        sourceId: s.id,
        evidence: { quote: 'Not filed', selectors: [], locator: { label: 'page', value: '4' } },
      });
    });
  });
  await expect(next.getByText('1 note isn’t under a question yet')).toBeVisible();
  await expect(next.getByRole('link', { name: 'File notes' })).toHaveAttribute('href', /q=unsorted/);
  await expect(questions.first().getByRole('link')).toHaveAccessibleName(/1 note, 1 from primary sources/);

  await expect(next.getByText(/back up|only in this browser/i)).toHaveCount(0);

  // What Bibliography asks for counts too: an annotated list wants each entry's annotation.
  await expect(next.getByText(/needs? a fix/)).toHaveCount(0);
  await page.evaluate(() => {
    const h = (window as unknown as { quotato: Hook }).quotato;
    h.session.write((doc) => h.setBibliographyOptions(doc, { annotated: true }));
  });
  await expect(next.getByText('1 citation needs a fix')).toBeVisible();
  await page.evaluate(() => {
    const h = (window as unknown as { quotato: Hook }).quotato;
    h.session.write((doc) => {
      const [s] = h.listSources(doc);
      if (!s) throw new Error('no source');
      h.editAnnotation(doc, s.id).save(doc, 'Why it matters.');
    });
  });
  await expect(next.getByText(/needs? a fix/)).toHaveCount(0);

  // A file is unread until a note comes from it, whatever the source's other files have.
  const [a, b] = ['a'.repeat(64), 'b'.repeat(64)];
  await page.evaluate(
    ([a, b]) => {
      const h = (window as unknown as { quotato: Hook }).quotato;
      h.session.write((doc) => {
        const [s] = h.listSources(doc);
        if (!s) throw new Error('no source');
        for (const sha of [a, b])
          h.addBlobRef(doc, s.id, { sha256: sha, mime: 'application/pdf', bytes: 1, name: 'x.pdf' });
        h.createNote(doc, {
          sourceId: s.id,
          evidence: { quote: 'From a', selectors: [], locator: { label: 'page', value: '5' }, blob: a },
        });
      });
    },
    [a, b],
  );
  await expect(next.getByRole('link', { name: 'Read' })).toHaveAttribute('href', new RegExp(`file=${b}$`));
});

// Decision 0018: the badge says where the project is and warns only on a real risk; its popover says why and has Open
// a backup. Start shows the same state. With no folder: Chromium offers one, WebKit is Safari not added to the Dock.
test('the storage badge: where the project is, Open a backup, and the same state on Start', async ({
  page,
  browserName,
}) => {
  await newProject(page, 'Badge');
  const first = page.url();
  const badge = page.locator('button[data-badge]');
  const pop = page.getByRole('dialog', { name: 'Where this project is' });
  const words = browserName === 'webkit' ? 'This browser may delete it' : 'In this browser';
  await expect(badge).toHaveText(words);
  const saved = page.getByText('Saved', { exact: true });
  expect((await saved.boundingBox())?.height).toBe(1); // announced, not shown
  await expect(saved).toHaveCSS('clip-path', /inset\(50%\)/);
  await badge.click();
  await expect(pop).toContainText(
    browserName === 'webkit'
      ? 'then open the copy there'
      : browserName === 'chromium'
        ? 'Connect a folder'
        : 'Download a copy',
  );
  await expect(pop.getByRole('button', { name: 'Connect a folder' })).toHaveCount(browserName === 'chromium' ? 1 : 0);
  await page.keyboard.press('Escape');

  // A backup of a project that's here offers merge or a copy; Open as a copy goes to the copy.
  const [download] = await Promise.all([page.waitForEvent('download'), backUp(page)]);
  await badge.click();
  await pop.locator('input[type=file]').setInputFiles((await download.path()) as string);
  await page
    .getByRole('dialog', { name: 'A backup of this project' })
    .getByRole('button', { name: 'Open as a copy' })
    .click();
  await expect(page).not.toHaveURL(first);

  await page.goto('/');
  const rows = page.getByRole('link', { name: /Badge/ });
  await expect(rows).toHaveCount(2);
  // A project that is just in this browser says nothing on its row; one that may be deleted says so.
  await expect(rows.filter({ hasText: words })).toHaveCount(browserName === 'webkit' ? 2 : 0);
  // Only Chromium can keep a folder; elsewhere Start says the projects are in this browser.
  await expect(page.getByRole('group', { name: 'Your folder' })).toHaveCount(browserName === 'chromium' ? 1 : 0);
  if (browserName !== 'chromium') await expect(page.getByText('use Download a copy from its menu')).toBeVisible();
});

// V8: a project the browser's storage won't open says so and points to Open a backup, instead of loading forever.
test('a project storage refuses to open shows how to get it back', async ({ page }) => {
  await newProject(page, 'Refused');
  const id = new URL(page.url()).searchParams.get('id');
  await page.goto('/');
  const row = page.getByRole('link', { name: /Refused/ });
  await expect(row).toBeVisible();
  // Set in the running app, then reached by its own link: WebKit can miss an init script.
  await page.evaluate((id) => {
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name: string, version?: number) => {
      if (name === `quotato:${id}`) throw new DOMException('refused', 'UnknownError');
      return open(name, version);
    };
  }, id);
  await row.click();
  await expect(page.getByRole('alert')).toContainText('This project couldn’t be opened from this browser’s storage.');
  await page.getByRole('link', { name: 'Open a backup' }).click();
  await expect(page.getByRole('button', { name: 'Open a backup' })).toBeVisible();
  // Start still lists it
  await expect(page.getByRole('link', { name: /A project this browser can’t read/ })).toBeVisible();
});

test('typing never changes the storage badge', async ({ page }) => {
  await newProject(page, 'Typing');
  const badge = page.locator('button[data-badge]');
  const words = await badge.innerText();
  await badge.evaluate((el) => {
    const seen = new Set([el.textContent]);
    new MutationObserver(() => seen.add(el.textContent)).observe(el, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    (window as unknown as { badgeWords: Set<string | null> }).badgeWords = seen;
  });
  await page.getByRole('main').getByRole('button', { name: 'Add a question' }).click();
  await field(page, 'Add a question').pressSequentially('Why did the boycott last so long?');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main').getByRole('region', { name: 'Questions' }).getByRole('listitem')).toHaveCount(1);
  const seen = await page.evaluate(() => [...(window as unknown as { badgeWords: Set<string> }).badgeWords]);
  expect(seen.map((w) => w.trim())).toEqual([words.trim()]);
});

test('questions: add, rename and delete through the sheet and the ⋯ menu, by keyboard', async ({ page }) => {
  await newProject(page, 'Questions');
  const main = page.getByRole('main');
  // The questions, not a sheet's nudges while it fades out.
  const rows = main.getByRole('region', { name: 'Questions' }).getByRole('listitem');
  // WebKit doesn't focus a clicked button, so there'd be no focus to give back: open it by keyboard.
  await main.getByRole('button', { name: 'Add a question' }).focus();
  await page.keyboard.press('Enter');
  await expect(field(page, 'Add a question')).toBeFocused();
  await field(page, 'Add a question').fill('Why salt?');
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Why salt?');
  await expect(rows).toContainText('No notes yet');
  await expect(main.getByRole('button', { name: 'Add a question' })).toBeFocused(); // the sheet gave focus back

  const options = main.getByRole('button', { name: 'Question options' });
  await options.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Delete question' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(options).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(field(page, 'Rename question')).toHaveValue('Why salt?');
  await field(page, 'Rename question').fill(QUESTION);
  await page.keyboard.press('Enter');
  await expect(rows).toContainText(QUESTION);
  await expect(sidebar(page).getByRole('link', { name: /^Q\d Why did salt get iodized\?/ })).toBeVisible();

  await options.click();
  await page.getByRole('menuitem', { name: 'Delete question' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete question' }).click();
  await expect(main.getByText('Write the questions your paper answers', { exact: true })).toBeVisible();
  await expect(sidebar(page).getByRole('link', { name: /^Q\d Why did salt/ })).toHaveCount(0);
});

test('focus has somewhere to go when the eighth question or a deleted one takes its target away', async ({ page }) => {
  await newProject(page, 'Eight');
  await page.evaluate(() => {
    const h = (window as unknown as { quotato: Hook }).quotato;
    h.session.write((doc) => {
      for (let i = 1; i <= 7; i++) h.createQuestion(doc, `Question ${i}`);
    });
  });
  const main = page.getByRole('main');
  const heading = main.getByRole('heading', { name: 'Questions' });
  await main.getByRole('button', { name: 'Add a question' }).focus();
  await page.keyboard.press('Enter');
  await field(page, 'Add a question').fill('Question 8');
  await page.keyboard.press('Enter');
  await expect(main.getByRole('button', { name: 'Add a question' })).toHaveCount(0); // the eighth: no more
  await expect(heading).toBeFocused();

  const last = main.getByRole('listitem').filter({ hasText: 'Question 8' });
  await last.getByRole('button', { name: 'Question options' }).click();
  await page.getByRole('menuitem', { name: 'Delete question' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete question' }).click();
  await expect(main.getByRole('listitem')).toHaveCount(7);
  await expect(heading).toBeFocused();

  await sidebar(page).getByRole('button', { name: 'Add a question' }).focus();
  await page.keyboard.press('Enter');
  await field(page, 'Add a question').fill('Question 8 again');
  await page.keyboard.press('Enter');
  await expect(sidebar(page).getByRole('button', { name: 'Add a question' })).toHaveCount(0);
  await expect(sidebar(page).getByRole('button', { name: /^Questions/ })).toBeFocused();
});

test('the menu on the bottom row opens upward when there is no room below', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 420 });
  await newProject(page, 'Short window');
  await page.evaluate(() => {
    const h = (window as unknown as { quotato: Hook }).quotato;
    h.session.write((doc) => {
      for (let i = 1; i <= 8; i++) h.createQuestion(doc, `Question ${i}`);
    });
  });
  const options = page.getByRole('main').getByRole('listitem').last().getByRole('button', { name: 'Question options' });
  // Flush with the bottom edge: no room below at all.
  await options.evaluate((b) => b.scrollIntoView({ block: 'end' }));
  await options.click();
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('menuitem', { name: 'Delete question' })).toBeInViewport({ ratio: 1 });
});

test('leaving with a change the browser has not stored asks first, in a project and on Start', async ({ page }) => {
  await newProject(page, 'Unstored');
  const projectUrl = page.url();
  await page.evaluate(() => {
    (window as unknown as { quotato: { session: { unsaved: boolean } } }).quotato.session.unsaved = true;
  });
  const asked: string[] = [];
  page.on('dialog', (d) => {
    asked.push(d.type());
    asked.length === 1 ? d.dismiss() : d.accept();
  });
  await page.goBack(); // to Start
  await expect.poll(() => asked).toEqual(['confirm']);
  await expect(page).toHaveURL(projectUrl);
  await page.getByRole('main').getByRole('button', { name: 'Add a question' }).click(); // still the writer
  await field(page, 'Add a question').fill(QUESTION);
  await page.getByRole('button', { name: 'Save question', exact: true }).click();
  await expect(page.getByRole('main').getByText(QUESTION)).toBeVisible();
  // Unloading asks through the browser's own prompt, which each engine gates differently: not tested here.
  await page.evaluate(() => {
    (window as unknown as { quotato: { session: { unsaved: boolean } } }).quotato.session.unsaved = false;
  });
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();

  // Start holds Quick cite's session.
  await page.goto('/');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { quotato: { session: { unsaved: boolean } } }).quotato.session.unsaved = true;
  });
  await page.getByRole('link', { name: /^Unstored/ }).click();
  await expect.poll(() => asked).toEqual(['confirm', 'confirm']);
  await expect(page).toHaveURL(projectUrl);
});

test('a note filed under a question survives reload and backup restore', async ({ page, browser }) => {
  await newProject(page, 'Filing');
  await page.getByRole('main').getByRole('button', { name: 'Add a question' }).click();
  await field(page, 'Add a question').fill(QUESTION);
  await page.getByRole('button', { name: 'Save question', exact: true }).click();
  // Through the model, as Read and Notes file a note.
  await page.evaluate(() => {
    const h = (window as unknown as { quotato: Hook }).quotato;
    h.session.write((doc) => {
      const sourceId = h.createSource(doc, { csl: { type: 'book', title: 'Salt' } });
      const note = h.createNote(doc, { sourceId, evidence: { quote: 'Goiter was common.', selectors: [] } });
      h.fileNote(doc, note, (h.listQuestions(doc)[0] as { id: string }).id);
    });
  });
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();

  const filed = async (p: Page) => {
    await go(p, /^Q\d Why did salt get iodized\?/);
    await expect(p.getByRole('region', { name: `Q1: ${QUESTION}` }).locator('article[data-note]')).toHaveText([
      /Goiter was common\./,
    ]);
    await expect(p.getByRole('region', { name: 'Unsorted' })).toContainText(
      'Highlights you make while reading land here.',
    );
  };
  await filed(page);
  await page.reload();
  await filed(page);

  const [download] = await Promise.all([page.waitForEvent('download'), backUp(page)]);
  const file = await download.path();
  const fresh = await browser.newContext();
  const b = await fresh.newPage();
  await b.goto('/');
  const [chooser] = await Promise.all([
    b.waitForEvent('filechooser'),
    b.getByRole('button', { name: 'Open a backup' }).click(),
  ]);
  await chooser.setFiles(file);
  await expect(b.getByText('Restored “Filing”.')).toBeVisible();
  await b.getByRole('link', { name: 'Filing' }).click();
  await filed(b);
  await fresh.close();
});

test('a second tab opens read-only under the R9 banner and can take over', async ({ page, context }) => {
  await newProject(page, 'Two tabs');
  const b = await context.newPage();
  await b.goto(page.url());
  const banner = (p: Page) => p.getByRole('status').filter({ hasText: 'This project is open in another tab.' });
  await expect(banner(b)).toBeVisible();
  const add = (p: Page) => p.getByRole('main').getByRole('button', { name: 'Add a question' });
  await expect(add(b)).toBeDisabled();
  await banner(b).getByRole('button', { name: 'Use it here' }).click();
  await expect(add(b)).toBeEnabled();
  await expect(banner(b)).toHaveCount(0);
  await expect(banner(page)).toBeVisible();
  await expect(add(page)).toBeDisabled();
});

test.describe('served as plain files', () => {
  test.use({ baseURL: 'http://127.0.0.1:4175' });

  test('a hard reload and a direct open of a project URL and a reader URL', async ({ page, context }) => {
    expect(await openInReader(page, JOULE)).toEqual({ pages: 6 });
    const reader = new URL(page.url());
    expect(reader.pathname).toBe('/p/read/');
    await page.reload();
    expect(await readerReady(page)).toEqual({ pages: 6 });
    await page.close(); // so the next tab is the writer

    const b = await context.newPage();
    await b.goto(`/p/?id=${reader.searchParams.get('id')}`);
    await expect(b.getByRole('heading', { level: 1 })).toHaveText('Reading');
    await b.goto(reader.pathname + reader.search);
    expect(await readerReady(b)).toEqual({ pages: 6 });
    // Pasted without the trailing slash: the server redirects to the folder and keeps the query.
    await b.goto(`/p/read${reader.search}`);
    await expect(b).toHaveURL(reader.href);
    expect(await readerReady(b)).toEqual({ pages: 6 });
  });
});

// V9 item 3: nudges as a question is written, never rewrites; the thesis in three slots with the theme words checked.
test('a question gets a how / why nudge as it is written, and the working thesis checks the theme words', async ({
  page,
}) => {
  await newProject(page, 'Thesis');
  const main = page.getByRole('main');
  const first = main.getByRole('textbox', { name: 'Question 1' });
  await first.fill('Did Michigan iodize salt?');
  await expect(main).toContainText('This one answers with yes or no. Try a how or why version?');
  await first.fill('Why did people start eating iodized salt?');
  await expect(main).not.toContainText('yes or no');
  await expect(main).toContainText('Add a time or place');
  await first.fill('Why did Michigan iodize salt and flour and milk and bread in 1924?');
  await expect(main).toContainText('Three “and”s might be more than one paper.');
  await first.fill('Why did Michigan iodize salt in 1924?');
  await expect(main.locator('.hints')).toHaveCount(0);
  await main.getByRole('button', { name: 'Save questions' }).click();
  await expect(main.getByRole('listitem').filter({ hasText: 'Why did Michigan' })).toHaveCount(1);

  await main.getByRole('button', { name: 'Add a question' }).click();
  await field(page, 'Add a question').fill('What changed after 1924 in Detroit?');
  await expect(page.locator('dialog[open]')).toContainText('Try a how or why version?');
  await page.locator('dialog[open]').getByRole('button', { name: 'Cancel' }).click();

  // An NHD project's theme words, from the project menu.
  await page.getByRole('button', { name: 'Thesis', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Project settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Project settings' });
  await settings.getByRole('checkbox', { name: 'This is a National History Day project' }).check();
  await settings.getByRole('combobox', { name: 'Category' }).selectOption('Website');
  await settings.getByLabel('Theme words').fill('innovation, impact,  influence, change,');
  await settings.getByRole('button', { name: 'Save settings' }).click();
  await expect(settings).toBeHidden();
  await main.getByRole('button', { name: 'Write a working thesis' }).click();
  const sheet = page.getByRole('dialog', { name: 'Your working thesis' });
  await sheet.getByLabel('Claim').fill('Iodized salt was an innovation that changed Michigan.');
  await expect(sheet.getByRole('status')).toHaveText('Not in your thesis yet: impact, influence.');
  await sheet.getByRole('textbox', { name: 'Reason 1' }).fill('Goiter rates fell, a public health impact.');
  await sheet.getByLabel('Significance').fill('It influenced how states think about food.');
  await expect(sheet.getByRole('status')).toHaveText('Your thesis uses every theme word.');
  await sheet.getByRole('button', { name: 'Save thesis' }).click();
  const thesis = page.getByRole('region', { name: 'Working thesis' });
  await expect(thesis).toContainText('Iodized salt was an innovation that changed Michigan.');
  await thesis.getByRole('button', { name: 'Show more' }).click(); // the reasons wait behind it
  await expect(thesis.getByRole('listitem')).toHaveText(['Goiter rates fell, a public health impact.']);

  // Each save is a new version on the ladder; the newest shows.
  await thesis.getByRole('button', { name: 'Edit' }).click();
  await expect(sheet.getByLabel('Claim')).toHaveValue('Iodized salt was an innovation that changed Michigan.');
  await sheet.getByLabel('Claim').fill('Iodized salt was a quiet innovation that changed Michigan.');
  await sheet.getByRole('button', { name: 'Save thesis' }).click();
  await expect(thesis).toContainText('a quiet innovation');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(thesis).toContainText('a quiet innovation');
  await page.getByRole('button', { name: 'Thesis', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Project settings' }).click();
  await expect(settings.getByRole('combobox', { name: 'Category' })).toHaveValue('website');
  await expect(settings.getByLabel('Theme words')).toHaveValue('innovation, impact, influence, change');
});

// The sidebar's Questions fold away to give the navigation room, and stay folded for the next visit.
test('the sidebar: questions fold, with Unsorted first and each question one line with its number', async ({
  page,
}) => {
  await newProject(page, 'Fold');
  await page.evaluate((first) => {
    const h = (window as unknown as { quotato: Hook }).quotato;
    h.session.write((doc) => {
      h.createQuestion(doc, first);
      h.createQuestion(doc, 'What changed in the years after the boycott ended?');
    });
  }, QUESTION);
  const toggle = sidebar(page).getByRole('button', { name: /^Questions/ });
  const links = sidebar(page).locator('#questions-list a');
  await expect(links).toHaveCount(3);
  await expect(links.first()).toContainText('Unsorted');
  await expect(links.nth(1)).toHaveText(/^Q1 Why did salt get iodized\?/);
  const height = (n: number) => links.nth(n).evaluate((a) => a.getBoundingClientRect().height);
  expect(await height(1)).toBe(await height(0)); // as tall as Unsorted, which is one line
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(links).toHaveCount(0);
  await page.reload();
  await expect(sidebar(page).getByRole('button', { name: /^Questions/ })).toHaveAttribute('aria-expanded', 'false');
  await sidebar(page)
    .getByRole('button', { name: /^Questions/ })
    .click();
  await expect(links).toHaveCount(3);
});
