import { expect, type Page, test } from '@playwright/test';
import { panel, rows } from './sources';

// The Sources screen at size: sources grouped by what they need, a summary whose numbers filter, search and
// facets with a line that says what is shown, rows that draw in batches, and a pane that opens on a click.

type Hook = {
  quotato: {
    session: { write(fn: (d: unknown) => void): void };
    createSource(d: unknown, i: unknown): string;
    createQuestion(d: unknown, t: string): string;
    createNote(d: unknown, i: unknown): string;
    fileNote(d: unknown, note: string, question: string): void;
  };
};

async function project(page: Page, title: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill(title);
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  return new URL(page.url()).searchParams.get('id') as string;
}

// `fix` books lack a publisher, `plain` ones are whole but have no notes, `done` ones each have a note on a page.
async function fill(page: Page, fix: number, plain: number, done: number) {
  await page.evaluate(
    ([fix, plain, done]) => {
      const q = (window as unknown as Hook).quotato;
      q.session.write((doc) => {
        const question = q.createQuestion(doc, 'What changed?');
        const book = (title: string, publisher?: string) =>
          q.createSource(doc, {
            csl: {
              type: 'book',
              title,
              author: [{ family: title.replace(/\W/g, ''), given: 'Pat' }],
              issued: { 'date-parts': [[1990]] },
              ...(publisher && { publisher }),
            },
          });
        for (let i = 1; i <= fix; i++) book(`Fix ${i}`);
        for (let i = 1; i <= plain; i++) book(`Plain ${i}`, 'Press');
        for (let i = 1; i <= done; i++) {
          const note = q.createNote(doc, {
            sourceId: book(`Done ${i}`, 'Press'),
            evidence: { quote: `A line from Done ${i}.`, selectors: [], locator: { label: 'page', value: '3' } },
          });
          q.fileNote(doc, note, question);
        }
      });
    },
    [fix, plain, done],
  );
}

const heads = (page: Page) => page.locator('.q-group__head');

test('a big project: groups by need, a summary that filters, batches, search and facets', async ({ page }) => {
  await project(page, 'Scale');
  await page.getByRole('link', { name: /^Sources/ }).click();
  await fill(page, 10, 35, 25);

  // Work that needs doing first; finished work folded away. The plain group draws 25 of its 35.
  await expect(heads(page)).toHaveText([/Needs a fix\s*10/, /Needs a file\s*35/, /Ready\s*25/]);
  await expect(rows(page)).toHaveCount(10 + 25);
  await page.getByRole('button', { name: 'Show 10 more' }).click();
  await expect(rows(page)).toHaveCount(10 + 35);

  // A number in the summary is a filter, and the line under the toolbar says so and takes it off.
  await page.getByRole('button', { name: /10 need a fix/ }).click();
  await expect(page.getByRole('status').filter({ hasText: '10 of 70 sources' })).toBeVisible();
  await expect(rows(page)).toHaveCount(10);
  await expect(heads(page)).toHaveCount(1);
  await page.getByRole('button', { name: 'Remove filter: Needs a fix' }).click();
  await expect(rows(page)).toHaveCount(10 + 25);

  // Search opens the group a match is in, even a folded one.
  await page.getByLabel('Search sources').fill('done 25');
  await expect(page.getByRole('status').filter({ hasText: '1 of 70 sources' })).toBeVisible();
  await expect(rows(page)).toHaveCount(1);
  await page.getByLabel('Search sources').fill('');
  await expect(rows(page)).toHaveCount(10 + 25);

  // Facets: the question narrows to the sources whose notes sit under it, which shows the folded group.
  await page.getByRole('button', { name: 'Filter' }).click();
  await page.getByRole('checkbox', { name: /Q1/ }).check();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('status').filter({ hasText: '25 of 70 sources' })).toBeVisible();
  await expect(rows(page)).toHaveCount(25);
  await page.getByRole('button', { name: 'Remove filter: What changed?' }).click();

  // No grouping: one list, in batches.
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'None' }).click();
  await expect(heads(page)).toHaveText([/All sources\s*70/]);
  await expect(rows(page)).toHaveCount(25);
  await page.getByRole('button', { name: 'Show 25 more' }).click();
  await expect(rows(page)).toHaveCount(50);
});

test('a row opens its details beside the list, and Escape or the close button puts them away', async ({ page }) => {
  await project(page, 'Pane');
  await page.getByRole('link', { name: /^Sources/ }).click();
  await fill(page, 0, 3, 0);
  await expect(rows(page)).toHaveCount(3);
  await expect(panel(page)).toHaveCount(0);

  const row = rows(page).filter({ hasText: 'Plain 2' });
  await row.locator('.q-source__select').click();
  await expect(panel(page).getByRole('heading', { level: 2 })).toHaveText('Plain 2');
  await expect(row.locator('.q-source__select')).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect(row.locator('.q-source__select')).toBeFocused();

  await row.locator('.q-source__select').click();
  await panel(page).getByRole('button', { name: 'Close details' }).click();
  await expect(panel(page)).toHaveCount(0);
});

test('a small project is flat rows with no toolbar, and the address can ask for a filter or a source', async ({
  page,
}) => {
  const id = await project(page, 'Small');
  await page.getByRole('link', { name: /^Sources/ }).click();
  await expect(page.locator('.q-toolbar')).toHaveCount(0);
  await fill(page, 2, 3, 2);
  await expect(rows(page)).toHaveCount(7);
  await expect(page.locator('.q-toolbar')).toHaveCount(0);
  await expect(heads(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /2 need a fix/ })).toBeVisible();

  await page.goto(`/p/sources/?id=${id}&need=fix`);
  await expect(page.getByRole('status').filter({ hasText: '2 of 7 sources' })).toBeVisible();
  await expect(rows(page)).toHaveCount(2);

  const first = await rows(page).first().getAttribute('data-source');
  await page.goto(`/p/sources/?id=${id}&source=${first}`);
  await expect(panel(page)).toHaveAttribute('data-source', first as string);
});

test('an empty project asks for a first source, with no summary or toolbar', async ({ page }) => {
  await project(page, 'Nothing');
  await page.getByRole('link', { name: /^Sources/ }).click();
  await expect(page.getByLabel('Paste a DOI, ISBN or web address')).toBeVisible();
  await expect(page.locator('.q-toolbar, .q-summary')).toHaveCount(0);
});
