import { expect, type Page, test } from '@playwright/test';
import { coverage, frameOf, notes, readerReady } from './anchor';
import { rows, titles } from './sources';

// V9 item 4, the sample project: opened from Start, an ordinary project the student can explore. In all three engines.

const TITLE = 'Sample: Brown v. Board of Education';
const OPINION = /^Brown v\. Board of Education$/;
const QUESTIONS = [
  'How did the Court get past the unclear history of the Fourteenth Amendment in 1954?',
  'Why did the Court say that separate schools are unequal, even when buildings and teachers match?',
  'Why did the Court ask for more argument before ordering any change in schools?',
];

const explore = (page: Page) => page.getByRole('button', { name: 'Explore a sample project' });
const nav = (page: Page, name: string) =>
  page
    .getByRole('navigation')
    .getByRole('link', { name: new RegExp(`^${name}`) })
    .click();

async function openSample(page: Page) {
  await page.goto('/');
  await explore(page).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(TITLE);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
}

const unsortedGroup = (page: Page) =>
  page.locator('section.q-group').filter({ has: page.locator('.q-group__label', { hasText: 'Unsorted' }) });

test('the sample opens from Start with its sources, questions, notes and working thesis', async ({ page }) => {
  await openSample(page);

  // Home: the questions, the thesis that uses every theme word, and the one note still to file.
  for (const q of QUESTIONS) await expect(page.getByRole('main').getByText(q, { exact: true })).toBeVisible();
  await expect(page.locator('.claim')).toContainText('started a revolution in how the Court judges schools');
  await page.locator('.thesis').getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByRole('dialog').getByText('Your thesis uses every theme word.')).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('1 note isn’t under a question yet')).toBeVisible();

  // Sources: the opinion with its file, the Archives page and the book.
  await nav(page, 'Sources');
  await expect(titles(page)).toHaveText([
    'Brown v. Board of Education',
    'Brown v. Board of Education (1954)',
    'The Souls of Black Folk: Essays and Sketches',
  ]);

  // Notes: eight notes is one page, a group a question, each holding the notes written for it.
  await nav(page, 'Notes');
  const column = (n: number) =>
    page.locator('section.q-group').filter({ has: page.locator('.q-chip', { hasText: new RegExp(`^Q${n}$`) }) });
  await expect(column(1).locator('article')).toHaveCount(2);
  await expect(column(1)).toContainText('At best, they are inconclusive.');
  await expect(column(2).locator('article')).toHaveCount(4);
  await expect(column(2)).toContainText('Separate educational facilities are inherently unequal.');
  await expect(column(2)).toContainText('The Archives says the ruling signaled the end of legal segregation');
  await expect(column(3).locator('article')).toHaveCount(1);
  await expect(unsortedGroup(page).locator('article')).toHaveCount(1);
});

test('the opinion opens in Read with every highlight drawn over its words', async ({ page }) => {
  await openSample(page);
  await nav(page, 'Sources');
  await rows(page)
    .filter({ has: page.locator('.q-source__title', { hasText: OPINION }) })
    .locator('.q-source__select')
    .click();
  await page.locator('aside[data-source]').getByRole('link', { name: 'Read', exact: true }).click();
  expect(await readerReady(page)).toEqual({ pages: 14 });
  const mine = await notes(page);
  expect(mine).toHaveLength(6);
  // Printed pages of 347 U.S., with the numbering already confirmed.
  expect(mine.map((n) => n.locator).sort()).toEqual(['489', '492', '493', '494', '495', '495']);
  for (const n of mine) {
    expect(n.page).toBeDefined();
    expect((await coverage(frameOf(page), n.page as number, n.quote, n.id)).cover).toBeGreaterThan(0.9);
  }
});

test('the bibliography prints the sample, split and annotated, with nothing to fix', async ({ page }) => {
  await openSample(page);
  await nav(page, 'Bibliography');
  const entry = page.locator('[data-entry]');
  await expect(entry).toHaveCount(3);
  await expect(page.getByRole('heading', { name: 'Primary Sources' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Secondary Sources' })).toBeVisible();
  await expect(entry.filter({ hasText: 'Brown v. Board of Education, 347 U.S. 483 (1954).' })).toBeVisible();
  await expect(entry.filter({ hasText: 'Du Bois, W. E. B.' })).toContainText('Chicago: A. C. McClurg, 1903.');
  await expect(page.getByRole('heading', { name: 'Nothing to fix' })).toBeVisible();
});

test('opening the sample again goes to the copy that is there, and its parts can be renamed and deleted', async ({
  page,
}) => {
  await openSample(page);
  const id = new URL(page.url()).searchParams.get('id');
  const renamed = 'How did the Court get past the history of the Amendment?';

  // Changed like any project's: a question renamed, one deleted, a note deleted.
  await page.getByRole('button', { name: 'Question options' }).first().click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.locator('dialog[open]').getByRole('textbox', { name: 'Question' }).fill(renamed);
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('main').getByText(renamed, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Question options' }).last().click();
  await page.getByRole('menuitem', { name: 'Delete question' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete question' }).click();
  await expect(page.getByRole('main').getByText(QUESTIONS[2] as string, { exact: true })).toBeHidden();
  await nav(page, 'Notes');
  const unsorted = unsortedGroup(page).locator('article');
  await expect(unsorted).toHaveCount(2); // the note of the deleted question joins the one waiting
  await unsorted.first().getByRole('button', { name: 'Note actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(unsorted).toHaveCount(1);

  // Back on Start it is one project, and exploring again opens it as it was left, not a second copy.
  await page.goto('/');
  await expect(page.locator('.projects li')).toHaveCount(1);
  await expect(page.locator('.projects')).toContainText(TITLE);
  await explore(page).click();
  await expect(page).toHaveURL(new RegExp(`id=${id}`));
  await expect(page.getByRole('main').getByText(renamed, { exact: true })).toBeVisible();
  await expect(page.getByRole('main').getByText(QUESTIONS[2] as string, { exact: true })).toBeHidden();
});

test('two tabs exploring at once build one sample', async ({ context }) => {
  const [a, b] = [await context.newPage(), await context.newPage()];
  await Promise.all([a.goto('/'), b.goto('/')]);
  await Promise.all([explore(a).click(), explore(b).click()]);
  await Promise.all([a.waitForURL(/\/p\/\?id=/), b.waitForURL(/\/p\/\?id=/)]);
  expect(new URL(a.url()).searchParams.get('id')).toBe(new URL(b.url()).searchParams.get('id'));
  const c = await context.newPage();
  await c.goto('/');
  await expect(c.locator('.projects li', { hasText: TITLE })).toHaveCount(1);
});

test('a failed download and a refused store say different things, and neither leaves a project', async ({ page }) => {
  await page.route('**/sample/brown-v-board.pdf', (r) => r.abort());
  await page.goto('/');
  await explore(page).click();
  await expect(page.getByText('Check your connection')).toBeVisible();
  await page.unroute('**/sample/brown-v-board.pdf');

  await page.evaluate(() => {
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name, v) => {
      if (name === 'quotato-files') throw new DOMException('full', 'QuotaExceededError');
      return open(name, v);
    };
  });
  await explore(page).click();
  await expect(page.getByText('refused to store the sample project')).toBeVisible();
  await expect(page.getByText('Check your connection')).toBeHidden();
  await expect(page.locator('.projects li', { hasText: TITLE })).toHaveCount(0);
});
