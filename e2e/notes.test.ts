import { expect, type Page, test } from '@playwright/test';

// V5 Notes (ui-plan.md, Notes): the board. Unsorted first, a column a question; a note files by drag or by its menu
// in two clicks, lands where it was dropped and stays there; New note takes a typed quote or the student's own words.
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
// `gone` are filed in Q1 first, from a third source then deleted.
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

const column = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const cards = (page: Page, name: string) => column(page, name).locator('article[data-note]');
const card = (page: Page, quote: string) => page.locator('article[data-note]', { hasText: quote });

test('a note dragged onto a question is filed there where it was dropped, and stays after a reload', async ({
  page,
}) => {
  await board(page, ['Alpha quote.', 'Bravo quote.', 'Charlie quote.'], ['Delta quote.', 'Echo quote.']);
  await expect(page.locator('section[data-col]').first()).toHaveAttribute('data-col', 'unsorted');
  // Onto the top half of Echo: before it.
  await card(page, 'Alpha quote.').dragTo(card(page, 'Echo quote.'), { targetPosition: { x: 40, y: 4 } });
  const after = async () => {
    await expect(cards(page, `Q1: ${Q1}`)).toHaveText([/Delta/, /Alpha/, /Echo/]);
    await expect(cards(page, 'Unsorted')).toHaveText([/Bravo/, /Charlie/]);
  };
  await after();
  // Within a column too: Echo to the top.
  await card(page, 'Echo quote.').dragTo(card(page, 'Delta quote.'), { targetPosition: { x: 40, y: 4 } });
  await expect(cards(page, `Q1: ${Q1}`)).toHaveText([/Echo/, /Delta/, /Alpha/]);
  await page.reload();
  await expect(cards(page, `Q1: ${Q1}`)).toHaveText([/Echo/, /Delta/, /Alpha/]);
  await expect(cards(page, 'Unsorted')).toHaveText([/Bravo/, /Charlie/]);
});

test('a note’s menu moves it in two clicks, and back to Unsorted', async ({ page }) => {
  await board(page, ['Alpha quote.', 'Bravo quote.']);
  const moveTo = async (quote: string, to: string) => {
    await card(page, quote).getByRole('button', { name: 'Note actions' }).click();
    await page.getByRole('menuitem', { name: `Move to ${to}` }).click();
  };
  await expect(card(page, 'Bravo quote.')).toContainText('Hale 2019, p. 47');
  await moveTo('Bravo quote.', `Q2: ${Q2}`);
  await expect(cards(page, `Q2: ${Q2}`)).toHaveText([/Bravo/]);
  await expect(cards(page, 'Unsorted')).toHaveText([/Alpha/]);
  // Where it is already is off.
  await card(page, 'Bravo quote.').getByRole('button', { name: 'Note actions' }).click();
  await expect(page.getByRole('menuitem', { name: `Move to Q2: ${Q2}` })).toBeDisabled();
  await page.keyboard.press('Escape');
  await moveTo('Bravo quote.', 'Unsorted');
  await expect(cards(page, 'Unsorted')).toHaveText([/Alpha/, /Bravo/]);
  await expect(column(page, `Q2: ${Q2}`)).toContainText('Drag notes here, or use Move to on a note.');
});

test('a column past six notes shows the rest on “N more”', async ({ page }) => {
  await board(
    page,
    Array.from({ length: 8 }, (_, i) => `Quote number ${i + 1}.`),
  );
  await expect(cards(page, 'Unsorted')).toHaveCount(6);
  await column(page, 'Unsorted').getByRole('button', { name: '2 more' }).click();
  await expect(cards(page, 'Unsorted')).toHaveCount(8);
  await column(page, 'Unsorted').getByRole('button', { name: 'Show fewer' }).click();
  await expect(cards(page, 'Unsorted')).toHaveCount(6);
});

test('New note takes a typed quote with its page or the student’s own words, and a column’s Add a note files it there', async ({
  page,
}) => {
  await board(page, []);
  await expect(column(page, 'Unsorted')).toContainText('Highlights you make while reading land here.');
  await column(page, `Q1: ${Q1}`).getByRole('button', { name: 'Add a note' }).click();
  const sheet = page.getByRole('dialog', { name: 'New note' });
  await sheet.getByLabel('Quote', { exact: true }).fill('The board did not order anything.');
  await sheet.getByLabel('Page of the quote').fill('52');
  await sheet.getByRole('button', { name: 'Add note' }).click();
  await expect(cards(page, `Q1: ${Q1}`)).toHaveText([/The board did not order anything\.[\s\S]*Hale 2019, p\. 52/]);
  // The student's own words, from Okafor: a paraphrase, unsorted.
  await page.getByRole('button', { name: 'New note' }).click();
  await sheet.getByLabel('Source').selectOption({ label: 'Goiter and the State' });
  await sheet.getByLabel('Your thinking').fill('Rates fell fast in cities, slower on farms.');
  await sheet.getByRole('button', { name: 'Add note' }).click();
  await expect(cards(page, 'Unsorted')).toHaveText([/Paraphrase[\s\S]*Rates fell fast[\s\S]*Okafor/]);
});

test('By source gives each source its own column', async ({ page }) => {
  await board(page, ['Alpha quote.'], ['Delta quote.']);
  await page.getByRole('group', { name: 'Group by' }).getByRole('button', { name: 'By source' }).click();
  await expect(cards(page, 'The Salt Box')).toHaveText([/Alpha|Delta/, /Alpha|Delta/]);
  await expect(cards(page, 'Goiter and the State')).toHaveCount(0);
  await expect(column(page, 'Unsorted')).toHaveCount(0);
});

test('a read-only tab shows the board without drag or edits', async ({ page, context }) => {
  await board(page, ['Alpha quote.']);
  const b = await context.newPage();
  await b.goto(page.url());
  await expect(b.getByRole('status').filter({ hasText: 'This project is open in another tab.' })).toBeVisible();
  await expect(card(b, 'Alpha quote.')).toHaveAttribute('draggable', 'false');
  await expect(b.getByRole('button', { name: 'New note' })).toBeDisabled();
  await card(b, 'Alpha quote.').getByRole('button', { name: 'Note actions' }).click();
  await expect(b.getByRole('menuitem', { name: `Move to Q1: ${Q1}` })).toBeDisabled();
});

test('a drop lands before the card it was dropped on when a deleted source’s note is hidden in the column', async ({
  page,
}) => {
  await board(page, ['Alpha quote.'], ['Delta quote.', 'Echo quote.'], ['Hidden quote.']);
  await expect(cards(page, `Q1: ${Q1}`)).toHaveText([/Delta/, /Echo/]);
  await card(page, 'Alpha quote.').dragTo(card(page, 'Echo quote.'), { targetPosition: { x: 40, y: 4 } });
  await expect(cards(page, `Q1: ${Q1}`)).toHaveText([/Delta/, /Alpha/, /Echo/]);
});

test('a note moves up and down its column from its menu, without a drag', async ({ page }) => {
  await board(page, [], ['Delta quote.', 'Echo quote.', 'Foxtrot quote.'], ['Hidden quote.']);
  const menu = async (quote: string, item: string) => {
    await card(page, quote).getByRole('button', { name: 'Note actions' }).click();
    await page.getByRole('menuitem', { name: item }).click();
    await expect(page.getByRole('menu')).toHaveCount(0); // gone, not still fading out
  };
  await menu('Foxtrot quote.', 'Move up');
  await expect(cards(page, `Q1: ${Q1}`)).toHaveText([/Delta/, /Foxtrot/, /Echo/]);
  await menu('Delta quote.', 'Move down');
  await expect(cards(page, `Q1: ${Q1}`)).toHaveText([/Foxtrot/, /Delta/, /Echo/]);
  await card(page, 'Foxtrot quote.').getByRole('button', { name: 'Note actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Move up' })).toBeDisabled();
});

test('picking a question in the sidebar while grouped by source goes back to questions, the same one again too', async ({
  page,
}) => {
  await board(page, ['Alpha quote.']);
  const groupBy = page.getByRole('group', { name: 'Group by' });
  const pick = () =>
    page
      .getByRole('navigation')
      .getByRole('link', { name: new RegExp(`^Q\\d ${Q2.replace('?', '\\?')}`) })
      .click();
  for (let i = 0; i < 2; i++) {
    await groupBy.getByRole('button', { name: 'By source' }).click();
    await expect(column(page, `Q2: ${Q2}`)).toHaveCount(0);
    await pick();
    await expect(column(page, `Q2: ${Q2}`)).toBeVisible();
    await expect(groupBy.getByRole('button', { name: 'By question' })).toHaveAttribute('aria-pressed', 'true');
  }
});

test('Move down on the last card shown keeps it in view, with focus on its menu', async ({ page }) => {
  const quotes = ['One.', 'Two.', 'Three.', 'Four.', 'Five.', 'Six.', 'Seven.'];
  await board(page, [], quotes);
  await expect(cards(page, `Q1: ${Q1}`)).toHaveCount(6);
  const actions = card(page, 'Six.').getByRole('button', { name: 'Note actions' });
  await actions.focus(); // from the keyboard: Safari doesn't focus a clicked button
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Move down' }).click();
  await expect(cards(page, `Q1: ${Q1}`)).toHaveText([/One/, /Two/, /Three/, /Four/, /Five/, /Seven/, /Six/]);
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
