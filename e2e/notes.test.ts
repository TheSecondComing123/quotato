import { expect, type Page, test } from '@playwright/test';

// V5 Notes (ui-plan.md, Notes), at every size. Up to twelve notes one page shows them all, a group a question, Unsorted
// first; past that it opens on a map of the questions, a question's notes group by source, and Sources is its own axis.
// A note files by dropping it on the dock that hangs under the toolbar while it is dragged, by its menu in two clicks,
// or ticked with others; it stays where it was put. New note takes a typed quote or the student's own words.
// In all three engines.

type Doc = unknown;
type Hook = {
  session: { write(fn: (doc: Doc) => void): void };
  createSource(doc: Doc, init: object): string;
  createNote(doc: Doc, init: object): string;
  createQuestion(doc: Doc, text: string): string;
  fileNote(doc: Doc, note: string, question: string): void;
  tombstone(doc: Doc, kind: 'source', id: string): void;
};

const Q1 = 'Why did Michigan act before any federal rule?';
const Q2 = 'How did doctors convince ordinary families?';

// A project with Hale's book and Okafor's article, two questions, the unsorted quotes `loose` and Q1's `filed`;
// `gone` are filed in Q1 first, from a third source then deleted. Past twelve notes it opens on the map.
async function board(page: Page, loose: string[], filed: string[] = [], gone: string[] = []) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Iodized salt');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible(); // the tab is the writer
  await page.evaluate(
    ({ loose, filed, gone, qs }) => {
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
        h.createSource(doc, {
          csl: { type: 'article-journal', title: 'Goiter and the State', author: [{ family: 'Okafor' }] },
        });
        const [q1] = qs.map((q) => h.createQuestion(doc, q));
        const deleted = h.createSource(doc, { csl: { type: 'book', title: 'Withdrawn' } });
        for (const quote of gone)
          h.fileNote(doc, h.createNote(doc, { sourceId: deleted, evidence: { quote, selectors: [] } }), q1 as string);
        h.tombstone(doc, 'source', deleted);
        const note = (quote: string) =>
          h.createNote(doc, {
            sourceId: hale,
            evidence: { quote, selectors: [], locator: { label: 'page', value: '47' } },
          });
        for (const quote of loose) note(quote);
        for (const quote of filed) h.fileNote(doc, note(quote), q1 as string);
      });
    },
    { loose, filed, gone, qs: [Q1, Q2] },
  );
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page
    .getByRole('navigation')
    .getByRole('link', { name: /^Notes/ })
    .click();
  await expect(page).toHaveURL(/\/p\/notes\//);
}

const group = (page: Page, name: string) =>
  page.locator('section.q-group').filter({ has: page.locator('.q-group__label', { hasText: name }) });
const cards = (page: Page, name: string) => group(page, name).locator('article[data-note]');
const card = (page: Page, quote: string) => page.locator('article[data-note]', { hasText: quote });
const sidebar = (page: Page) => page.getByRole('navigation');
const openQuestion = (page: Page, n: number) =>
  sidebar(page)
    .getByRole('link', { name: new RegExp(`^Q${n} `) })
    .click();
const by = (page: Page, axis: 'Questions' | 'Sources') =>
  page.getByRole('group', { name: 'Notes by' }).getByRole('button', { name: axis });

// A card dragged onto a place in the dock: the dock only exists once the drag has started, so move first, then look.
async function dragToDock(page: Page, quote: string, to: string) {
  const from = card(page, quote);
  await from.hover();
  await page.mouse.down();
  const at = (await from.boundingBox()) as { x: number; y: number };
  await page.mouse.move(at.x + 60, at.y + 24, { steps: 6 });
  const place = page.locator('.q-dock__to', { hasText: to });
  await expect(place).toBeVisible();
  const b = (await place.boundingBox()) as { x: number; y: number; width: number; height: number };
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
  await expect(place).toHaveClass(/is-over/); // the pointer is over it, so a drop is taken
  await page.mouse.up();
  await expect(page.locator('.q-dock')).toHaveCount(0);
}

test('a note dragged onto a question in the dock is filed there, and stays after a reload', async ({ page }) => {
  await board(page, ['Alpha quote.', 'Bravo quote.', 'Charlie quote.'], ['Delta quote.', 'Echo quote.']);
  await expect(page.locator('section.q-group').first()).toContainText('Unsorted');
  await expect(page.locator('.q-dock')).toHaveCount(0);
  await dragToDock(page, 'Alpha quote.', 'Q1');
  const after = async () => {
    await expect(cards(page, Q1)).toHaveText([/Delta/, /Echo/, /Alpha/]);
    await expect(cards(page, 'Unsorted')).toHaveText([/Bravo/, /Charlie/]);
  };
  await after();
  // And back to Unsorted from the question it is in.
  await dragToDock(page, 'Echo quote.', 'Unsorted');
  await expect(cards(page, Q1)).toHaveText([/Delta/, /Alpha/]);
  await expect(cards(page, 'Unsorted')).toHaveText([/Bravo/, /Charlie/, /Echo/]);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  await expect(cards(page, Q1)).toHaveText([/Delta/, /Alpha/]);
  await expect(cards(page, 'Unsorted')).toHaveText([/Bravo/, /Charlie/, /Echo/]);
});

test('a note’s menu moves it in two clicks, and back to Unsorted', async ({ page }) => {
  await board(page, ['Alpha quote.', 'Bravo quote.']);
  const moveTo = async (quote: string, to: string) => {
    await card(page, quote).getByRole('button', { name: 'Note actions' }).click();
    await page.getByRole('menuitem', { name: `Move to ${to}` }).click();
  };
  await expect(card(page, 'Bravo quote.')).toContainText('Hale 2019, p. 47');
  await moveTo('Bravo quote.', `Q2: ${Q2}`);
  await expect(cards(page, Q2)).toHaveText([/Bravo/]);
  await expect(cards(page, 'Unsorted')).toHaveText([/Alpha/]);
  // Where it is already is off.
  await card(page, 'Bravo quote.').getByRole('button', { name: 'Note actions' }).click();
  await expect(page.getByRole('menuitem', { name: `Move to Q2: ${Q2}` })).toBeDisabled();
  await page.keyboard.press('Escape');
  await moveTo('Bravo quote.', 'Unsorted');
  await expect(cards(page, 'Unsorted')).toHaveText([/Alpha/, /Bravo/]);
  await expect(group(page, Q2)).toHaveCount(0);
});

test('a note that is Unsorted has Move to on its card', async ({ page }) => {
  await board(page, ['Alpha quote.'], ['Delta quote.']);
  await expect(card(page, 'Delta quote.').getByRole('button', { name: 'Move to', exact: true })).toHaveCount(0);
  await card(page, 'Alpha quote.').getByRole('button', { name: 'Move to', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Move to Unsorted' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: `Move to Q2: ${Q2}` }).click();
  await expect(cards(page, Q2)).toHaveText([/Alpha/]);
});

test('ticked notes move together, and Shift ticks a run', async ({ page }) => {
  await board(page, ['Alpha quote.', 'Bravo quote.', 'Charlie quote.', 'Delta quote.']);
  const tick = (quote: string, shift = false) =>
    card(page, quote)
      .getByRole('checkbox', { name: 'Select this note' })
      .click({ modifiers: shift ? ['Shift'] : [] });
  await tick('Alpha quote.');
  await expect(page.getByRole('status').filter({ hasText: '1 selected' })).toBeVisible();
  await tick('Charlie quote.', true);
  await expect(page.getByRole('status').filter({ hasText: '3 selected' })).toBeVisible();
  const bar = page.locator('.q-toolbar');
  await bar.getByRole('button', { name: 'Move to', exact: true }).click();
  await page.getByRole('menuitem', { name: `Move to Q2: ${Q2}` }).click();
  await expect(cards(page, Q2)).toHaveText([/Alpha/, /Bravo/, /Charlie/]);
  await expect(cards(page, 'Unsorted')).toHaveText([/Delta/]);
  await expect(page.getByRole('status').filter({ hasText: 'selected' })).toHaveCount(0);
  // Escape lets go of a pick.
  await tick('Delta quote.');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('status').filter({ hasText: 'selected' })).toHaveCount(0);
});

test('past twelve notes it opens on a map of the questions, and a tile opens one question’s notes', async ({
  page,
}) => {
  await board(
    page,
    Array.from({ length: 8 }, (_, i) => `Loose ${i + 1}.`),
    Array.from({ length: 6 }, (_, i) => `Filed ${i + 1}.`),
  );
  await expect(page.locator('[data-tile]')).toHaveCount(3);
  await expect(page.locator('[data-tile="unsorted"]')).toContainText('8');
  await expect(page.locator('.q-tile', { hasText: Q1 })).toContainText('6 notes from 1 source');
  await expect(page.locator('.q-tile', { hasText: Q2 })).toContainText('No notes yet');
  await page.locator('.q-tile', { hasText: Q1 }).click();
  await expect(page).toHaveURL(/[?&]q=/);
  await expect(page.getByRole('heading', { level: 2, name: Q1 })).toBeVisible();
  await expect(page.locator('article[data-note]')).toHaveCount(6);
  await page.getByRole('link', { name: 'All questions' }).click();
  await expect(page.locator('[data-tile]')).toHaveCount(3);
  // Unsorted is a plain run of cards to file from.
  await page.locator('[data-tile="unsorted"]').click();
  await expect(page.getByRole('heading', { level: 2, name: 'Unsorted' })).toBeVisible();
  await expect(page.locator('article[data-note]')).toHaveCount(8);
  await expect(page.locator('section.q-group')).toHaveCount(0);
});

test('a question of many notes draws its first twenty-five and the rest on “Show more”', async ({ page }) => {
  await board(
    page,
    [],
    Array.from({ length: 40 }, (_, i) => `Quote ${i + 1}.`),
  );
  await openQuestion(page, 1);
  await expect(page.locator('article[data-note]')).toHaveCount(25);
  await page.getByRole('button', { name: 'Show 15 more' }).click();
  await expect(page.locator('article[data-note]')).toHaveCount(40);
  await expect(page.getByRole('button', { name: /^Show \d+ more$/ })).toHaveCount(0);
  // Search narrows to the matches, and says how many.
  await page.getByRole('textbox', { name: 'Search these notes' }).fill('3');
  await expect(page.locator('article[data-note]')).toHaveCount(13); // 3, 13, 23 and 30 to 39
  await expect(page.getByText('13 of 40 notes')).toBeVisible();
});

test('New note takes a typed quote with its page or the student’s own words, and from a question it is filed there', async ({
  page,
}) => {
  await board(page, []);
  await expect(page.getByText('No notes yet. Highlight while you read, or type one with New note.')).toBeVisible();
  await openQuestion(page, 1);
  await expect(page.getByText('Drag notes here, or use Move to on a note.')).toBeVisible();
  await page.getByRole('button', { name: 'New note' }).click();
  const sheet = page.getByRole('dialog', { name: 'New note' });
  await sheet.getByLabel('Quote', { exact: true }).fill('The board did not order anything.');
  await sheet.getByLabel('Page of the quote').fill('52');
  await sheet.getByRole('button', { name: 'Add note' }).click();
  await expect(page.locator('article[data-note]')).toHaveText([
    /The board did not order anything\.[\s\S]*Hale 2019, p\. 52/,
  ]);
  // The student's own words, from Okafor: a paraphrase, unsorted.
  await page.getByRole('link', { name: 'All questions' }).click();
  await page.getByRole('button', { name: 'New note' }).click();
  await sheet.getByLabel('Source').selectOption({ label: 'Goiter and the State' });
  await sheet.getByLabel('Your thinking').fill('Rates fell fast in cities, slower on farms.');
  await sheet.getByRole('button', { name: 'Add note' }).click();
  await expect(cards(page, 'Unsorted')).toHaveText([/Paraphrase[\s\S]*Rates fell fast[\s\S]*Okafor/]);
});

test('Sources is its own axis: one row for each source that has notes, and a source’s notes group by question', async ({
  page,
}) => {
  await board(page, ['Alpha quote.'], ['Delta quote.']);
  await by(page, 'Sources').click();
  await expect(by(page, 'Sources')).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/by=source/);
  const rows = page.locator('[data-source-row]');
  await expect(rows).toHaveCount(1); // Okafor has no notes yet
  await expect(rows.first()).toContainText('The Salt Box');
  await expect(rows.first()).toContainText('Hale 2019, Book');
  await expect(rows.first()).toContainText('2 notes');
  await expect(page.getByText('has no notes yet')).toBeVisible();
  await rows.first().click();
  await expect(page.getByRole('heading', { level: 2, name: 'The Salt Box' })).toBeVisible();
  await expect(cards(page, 'Unsorted')).toHaveText([/Alpha/]);
  await expect(cards(page, Q1)).toHaveText([/Delta/]);
  await page.getByRole('link', { name: 'All sources' }).click();
  await expect(rows).toHaveCount(1);
  await by(page, 'Questions').click();
  await expect(page).not.toHaveURL(/by=source/);
  await expect(cards(page, 'Unsorted')).toHaveText([/Alpha/]);
});

test('a read-only tab shows the notes without drag or edits', async ({ page, context }) => {
  await board(page, ['Alpha quote.']);
  const b = await context.newPage();
  await b.goto(page.url());
  await expect(b.getByRole('status').filter({ hasText: 'This project is open in another tab.' })).toBeVisible();
  await expect(card(b, 'Alpha quote.')).toHaveAttribute('draggable', 'false');
  await expect(card(b, 'Alpha quote.').getByRole('checkbox')).toHaveCount(0);
  await expect(b.getByRole('button', { name: 'New note' })).toBeDisabled();
  await card(b, 'Alpha quote.').getByRole('button', { name: 'Note actions' }).click();
  await expect(b.getByRole('menuitem', { name: `Move to Q1: ${Q1}` })).toBeDisabled();
});

test('a note moves up and down its question from its menu, without a drag', async ({ page }) => {
  await board(page, [], ['Delta quote.', 'Echo quote.', 'Foxtrot quote.'], ['Hidden quote.']);
  const menu = async (quote: string, item: string) => {
    await card(page, quote).getByRole('button', { name: 'Note actions' }).click();
    await page.getByRole('menuitem', { name: item }).click();
    await expect(page.getByRole('menu')).toHaveCount(0); // gone, not still fading out
  };
  await menu('Foxtrot quote.', 'Move up');
  await expect(cards(page, Q1)).toHaveText([/Delta/, /Foxtrot/, /Echo/]);
  await menu('Delta quote.', 'Move down');
  await expect(cards(page, Q1)).toHaveText([/Foxtrot/, /Delta/, /Echo/]);
  await card(page, 'Foxtrot quote.').getByRole('button', { name: 'Note actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Move up' })).toBeDisabled();
});

test('picking a question in the sidebar from the Sources axis goes back to questions, the same one again too', async ({
  page,
}) => {
  await board(page, ['Alpha quote.']);
  for (let i = 0; i < 2; i++) {
    await by(page, 'Sources').click();
    await expect(page).toHaveURL(/by=source/);
    await openQuestion(page, 2);
    await expect(page.getByRole('heading', { level: 2, name: Q2 })).toBeVisible();
    await expect(page).not.toHaveURL(/by=source/);
    await expect(by(page, 'Questions')).toHaveAttribute('aria-pressed', 'true');
  }
});

test('Move down on the last card shown keeps it in view, with focus on its menu', async ({ page }) => {
  const quotes = Array.from({ length: 31 }, (_, i) => `Quote ${i + 1}.`);
  await board(page, [], quotes);
  await openQuestion(page, 1);
  await expect(cards(page, 'Hale 2019')).toHaveCount(25);
  const actions = card(page, 'Quote 25.').getByRole('button', { name: 'Note actions' });
  await actions.focus(); // from the keyboard: Safari doesn't focus a clicked button
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Move down' }).click();
  await expect(cards(page, 'Hale 2019')).toHaveCount(31);
  await expect(cards(page, 'Hale 2019').nth(25)).toContainText('Quote 25.');
  await expect(actions).toBeFocused();
});

// V9 item 2: blind paraphrase, per note and off by default; Peek always works; shared words underlined, no score.
test('a paraphrase can be written with its quote hidden, and the words it shares with the quote are marked', async ({
  page,
}) => {
  const QUOTE = 'In 1924 Michigan added iodine to table salt, and goiter rates fell within a decade.';
  await board(page, [QUOTE, 'Bravo quote.', 'Charlie quote.', 'Delta quote.']);
  const think = async (quote: string) => {
    await card(page, quote).getByRole('button', { name: 'Note actions' }).click();
    await page.getByRole('menuitem', { name: /your thinking/ }).click();
    return page.getByRole('dialog', { name: 'Your thinking' });
  };
  // Three paraphrases written in the open, then blind is offered.
  for (const q of ['Bravo quote.', 'Charlie quote.', 'Delta quote.']) {
    const s = await think(q);
    await s.getByRole('button', { name: 'Paraphrase' }).click();
    await expect(s.getByLabel('Hide the quote while I write')).not.toBeChecked();
    await s.getByLabel('In your own words').fill(`My words for ${q}`);
    await s.getByRole('button', { name: 'Save thinking' }).click();
    await expect(card(page, q)).toContainText(`My words for ${q}`);
  }
  const sheet = await think(QUOTE);
  await expect(sheet.getByRole('blockquote')).toContainText('added iodine');
  await sheet.getByRole('button', { name: 'Paraphrase' }).click();
  await expect(sheet).toContainText('Three paraphrases in.');
  await sheet.getByLabel('Hide the quote while I write').check();
  await expect(sheet.getByRole('blockquote')).toHaveCount(0);
  await expect(sheet).toContainText('The quote is hidden while you write.');
  await sheet.getByRole('button', { name: 'Peek' }).click();
  await expect(sheet.getByRole('blockquote')).toContainText('added iodine');
  await sheet.getByRole('button', { name: 'Hide it again' }).click();
  await expect(sheet.getByRole('blockquote')).toHaveCount(0);

  await sheet
    .getByLabel('In your own words')
    .fill('In 1924 Michigan officials added iodine to table salt so fewer people got sick.');
  const shared = sheet.getByRole('region', { name: 'Words from the quote' });
  await expect(shared.locator('mark')).toHaveText(['added iodine to table salt']);
  await sheet.getByLabel('In your own words').fill('By 1934 thyroid swelling had dropped across the state.');
  await expect(shared).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Save thinking' }).click();
  await expect(card(page, QUOTE)).toContainText('By 1934 thyroid swelling had dropped across the state.');

  // Blind is the note's own setting, kept after a reload; other notes stay open.
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.reload();
  const again = await think(QUOTE);
  await expect(again.getByLabel('Hide the quote while I write')).toBeChecked();
  await expect(again.getByRole('blockquote')).toHaveCount(0);
  await again.getByRole('button', { name: 'Cancel' }).click();
  const other = await think('Bravo quote.');
  await expect(other.getByLabel('Hide the quote while I write')).not.toBeChecked();
  await expect(other.getByRole('blockquote')).toBeVisible();
});
