import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { backUp, openSource } from './sources';

// V6 Bibliography (ui-plan.md, Bibliography): the list as it prints, copied whole with its title; NHD's annotated
// and split options; the check panel; collections; a refused clipboard. In all three engines.

type Doc = unknown;
type Hook = {
  session: { write(fn: (doc: Doc) => void): void };
  createSource(doc: Doc, init: object): string;
  createNote(doc: Doc, init: object): string;
  createQuestion(doc: Doc, text: string): string;
  fileNote(doc: Doc, note: string, question: string): void;
  setSourceFields(doc: Doc, id: string, fields: object): void;
  setSpeaker(doc: Doc, note: string, speaker: object): void;
  tombstone(doc: Doc, kind: 'source' | 'note', id: string): void;
  listNotes(doc: Doc): { id: string; evidence?: { quote: string } }[];
  lastCopy?: { html: string; text: string };
};
type W = { quotato: Hook };

// A project with Okafor's article and Hale's book, a Hale note filed under a question, and `more` run in the write.
async function project(page: Page, more = '') {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Iodized salt');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible(); // the tab is the writer
  await page.evaluate((more) => {
    const h = (window as unknown as W).quotato;
    h.session.write((doc) => {
      const okafor = h.createSource(doc, {
        csl: { type: 'article-journal', title: 'Goiter and the State', author: [{ family: 'Okafor' }] },
      });
      const hale = h.createSource(doc, {
        csl: { type: 'book', title: 'The Salt Box', author: [{ family: 'Hale' }], issued: { 'date-parts': [[2019]] } },
      });
      const q = h.createQuestion(doc, 'Why did Michigan act first?');
      h.fileNote(doc, h.createNote(doc, { sourceId: hale, evidence: { quote: 'Salt.', selectors: [] } }), q);
      // biome-ignore lint/security/noGlobalEval: the test's own setup string
      if (more) eval(more);
    });
  }, more);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page
    .getByRole('navigation')
    .getByRole('link', { name: /^Bibliography/ })
    .click();
  await expect(page).toHaveURL(/\/p\/bibliography\//);
}

const entries = (page: Page) => page.locator('[data-entry]');

// The style is a menu in the page bar: its trigger names the style in use, its items are the three styles.
const styleMenu = (page: Page) => page.getByRole('button', { name: /^Style:/ });
async function setStyle(page: Page, name: 'MLA 9' | 'Chicago 17 notes' | 'APA 7') {
  await styleMenu(page).click();
  await page.getByRole('menuitemradio', { name }).click();
}

// How many citations the panel says need a fix; none says so in a sentence instead.
const needing = (page: Page) =>
  page.getByRole('complementary').getByRole('button', { name: /^\d+ citations? needs? a fix$/ });

const nav = (page: Page, name: string) =>
  page
    .getByRole('navigation')
    .getByRole('link', { name: new RegExp(`^${name}`) })
    .click();

// Copies a Salt Box note from its menu on the Notes board.
async function copyNote(page: Page, item: string, quote = 'Salt.') {
  await nav(page, 'Notes');
  await page.evaluate(() => {
    delete (window as unknown as W).quotato.lastCopy;
  });
  const card = page.locator('[data-note]').filter({ hasText: quote });
  await card.getByRole('button', { name: 'Note actions' }).click();
  await card.getByRole('menuitem', { name: item }).click();
  await page.waitForFunction(() => (window as unknown as W).quotato.lastCopy);
  return page.evaluate(() => (window as unknown as W).quotato.lastCopy as { html: string; text: string });
}

async function copy(page: Page) {
  await page.evaluate(() => {
    delete (window as unknown as W).quotato.lastCopy;
  });
  await page.getByRole('button', { name: /^Copy (works cited|bibliography|references)$/ }).click();
  await page.waitForFunction(() => (window as unknown as W).quotato.lastCopy);
  return page.evaluate(() => (window as unknown as W).quotato.lastCopy as { html: string; text: string });
}

test.beforeEach(async ({ context, browserName }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
});

test('the list prints in the style’s order and copies whole, with its title and a hanging indent', async ({ page }) => {
  await project(page);
  await expect(entries(page)).toHaveText([/Hale\. The Salt Box\. 2019\./, /Okafor\. Goiter and the State\./]);
  const mla = await copy(page);
  expect(mla.text).toMatch(/^Works Cited\n\nHale\. The Salt Box\. 2019\.\n\nOkafor\. Goiter and the State\./);
  expect(mla.html).toContain(
    '<meta charset="utf-8"><p style="text-align:center">Works Cited</p><p style="margin:0 0 0 0.5in;text-indent:-0.5in">Hale. <i>The Salt Box</i>. 2019.</p>',
  );
  expect(mla.text).not.toContain('Not copied');

  await setStyle(page, 'Chicago 17 notes');
  await expect(page.getByRole('heading', { level: 2, name: 'Bibliography', exact: true })).toBeVisible();
  expect((await copy(page)).text).toMatch(/^Bibliography\n\nHale\. The Salt Box\. 2019\./);
});

test('annotated and split copy the annotations under their sections; the prompts and question chips stay behind', async ({
  page,
}) => {
  await project(page);
  const panel = page.getByRole('complementary');
  await expect(entries(page)).toHaveCount(2);
  await page.getByLabel('Annotated (NHD)').check();
  await page.getByLabel('Split primary and secondary').check();
  await expect(needing(page)).toHaveText('2 citations need a fix'); // each source's role and annotation
  await panel.getByRole('region', { name: 'The Salt Box' }).getByRole('button', { name: 'Primary' }).click();
  await panel.getByRole('region', { name: 'Goiter and the State' }).getByRole('button', { name: 'Secondary' }).click();
  await entries(page).filter({ hasText: 'Hale' }).getByRole('button', { name: 'Add an annotation' }).click();
  const box = page.getByRole('textbox', { name: 'Annotation' });
  await expect(box).toHaveAttribute('placeholder', /How did you use this source/);
  await box.fill('Hale dates the first iodized salt to\n1924.');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(entries(page).filter({ hasText: 'Hale' })).toContainText('Hale dates the first iodized salt to 1924.');
  await expect(entries(page).filter({ hasText: 'Hale' }).getByLabel('Questions it answers, not copied')).toContainText(
    'Q1',
  );
  // Hale's role and annotation are done (its note still wants a page); Okafor's annotation is left
  await expect(
    panel.getByRole('region', { name: 'The Salt Box' }).getByRole('button', { name: 'Primary' }),
  ).toHaveCount(0);
  await expect(
    panel.getByRole('region', { name: 'The Salt Box' }).getByRole('button', { name: 'Add an annotation' }),
  ).toHaveCount(0);
  await expect(
    panel.getByRole('region', { name: 'Goiter and the State' }).getByRole('button', { name: 'Add an annotation' }),
  ).toBeVisible();

  const out = await copy(page);
  expect(out.text).toMatch(
    /^Annotated Bibliography\n\nPrimary Sources\n\nHale\. The Salt Box\. 2019\.\nHale dates the first iodized salt to 1924\.\n\nSecondary Sources\n\nOkafor\./,
  );
  expect(out.html).toContain('<p style="margin:0 0 0 0.5in">Hale dates the first iodized salt to 1924.</p>');
  expect(out.text).not.toMatch(/Q1|How did you use|Not copied/);
});

test('a collection stands in the list for the items in it', async ({ page }) => {
  await project(
    page,
    `const box = h.createSource(doc, { csl: { type: 'collection', title: 'Kellogg Papers', archive: 'Bentley Library' } });
     const item = h.createSource(doc, { csl: { type: 'document', title: 'Letter to the Board' } });
     h.setSourceFields(doc, item, { collectionId: box });`,
  );
  await expect(entries(page)).toHaveCount(3);
  await expect(entries(page).filter({ hasText: 'Kellogg Papers' })).toHaveCount(1);
  await expect(entries(page).filter({ hasText: 'Letter to the Board' })).toHaveCount(0);
});

test('split, a section opens with its author’s name even when the other section has the same author', async ({
  page,
}) => {
  await project(
    page,
    `h.setSourceFields(doc, hale, { role: 'primary' }); h.setSourceFields(doc, okafor, { role: 'secondary' }); h.setSourceFields(doc, h.createSource(doc, { csl: { type: 'book', title: 'Iodine Days', author: [{ family: 'Hale' }], issued: { 'date-parts': [[2021]] } } }), { role: 'secondary' });`,
  );
  await page.getByLabel('Split primary and secondary').check();
  await expect(entries(page)).toHaveCount(3);
  expect((await copy(page)).text).toMatch(
    /Primary Sources\n\nHale\. The Salt Box\. 2019\.\n\nSecondary Sources\n\nHale\. Iodine Days\. 2021\.\n\nOkafor\./,
  );
});

test('a refused clipboard says so and selects the paste to copy by hand, without the chips or prompts', async ({
  page,
}) => {
  await project(page);
  await expect(entries(page)).toHaveCount(2);
  await page.getByLabel('Annotated (NHD)').check();
  await expect(page.getByRole('button', { name: 'Add an annotation' }).first()).toBeVisible();
  await page.evaluate(() => {
    navigator.clipboard.write = () => Promise.reject(new DOMException('no', 'NotAllowedError'));
  });
  await page.getByRole('button', { name: 'Copy works cited' }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'Your browser blocked copying, so the list is selected below. Copy it yourself.',
  );
  await expect
    .poll(() => page.evaluate(() => getSelection()?.toString().replace(/\s+/g, ' ').trim()))
    .toBe('Annotated Bibliography Hale. The Salt Box. 2019. Okafor. Goiter and the State.');
});

test('an empty project points to Add source; a read-only tab can’t change the list', async ({ page, context }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Empty');
  await page.getByRole('button', { name: 'Create project' }).click();
  await page
    .getByRole('navigation')
    .getByRole('link', { name: /^Bibliography/ })
    .click();
  await expect(page.getByText('Your bibliography fills in as you add sources.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Add source' })).toBeVisible();

  await project(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(other.locator('[data-entry]')).toHaveCount(2);
  await expect(other.getByLabel('Annotated (NHD)')).toBeDisabled();
  await expect(styleMenu(other)).toBeDisabled();
});

test('Export saves the list as a web page, RTF and text, and every source as CSL-JSON and RIS', async ({ page }) => {
  await project(page);
  await expect(entries(page)).toHaveCount(2);
  const save = async (item: RegExp) => {
    await page.getByRole('button', { name: 'Export' }).click();
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('menuitem', { name: item }).click(),
    ]);
    await expect(page.getByRole('menu')).toHaveCount(0);
    return { name: file.suggestedFilename(), text: readFileSync((await file.path()) as string, 'utf8') };
  };
  const html = await save(/\.html/);
  expect(html.name).toBe('Iodized salt Works Cited.html');
  expect(html.text).toMatch(/^<!DOCTYPE html>[\s\S]*<title>Works Cited<\/title>[\s\S]*<i>The Salt Box<\/i>/);
  const rtf = await save(/\.rtf/);
  expect(rtf.text).toMatch(/^\{\\rtf1[\s\S]*\\pard\\li720\\fi-720 Hale\. \{\\i The Salt Box\}\. 2019\.\\par/);
  expect((await save(/\.txt/)).text).toMatch(/^Works Cited\n\nHale\. The Salt Box\. 2019\.\n\nOkafor\./);
  const json = await save(/CSL-JSON/);
  expect(json.name).toBe('Iodized salt.csl.json');
  expect(JSON.parse(json.text).map((i: { title: string }) => i.title)).toEqual([
    'Goiter and the State',
    'The Salt Box',
  ]);
  expect((await save(/RIS/)).text).toMatch(/^TY {2}- JOUR[\s\S]*TI {2}- The Salt Box/);
});

test('a source the style prints nothing for is flagged in the list and in the panel', async ({ page }) => {
  await project(page, `h.createSource(doc, { csl: { type: 'book' } });`);
  await expect(entries(page)).toHaveCount(3);
  await expect(entries(page).nth(2)).toContainText('The style prints nothing for this source');
  await expect(page.getByRole('complementary')).toContainText('The style prints nothing for this source');
});

test('with only a source the style prints nothing for, the list can’t be exported but the sources can', async ({
  page,
}) => {
  await project(
    page,
    `h.tombstone(doc, 'source', okafor); h.tombstone(doc, 'source', hale); h.createSource(doc, { csl: { type: 'book' } });`,
  );
  await expect(page.getByRole('complementary')).toContainText('The style prints nothing for this source');
  await page.getByRole('button', { name: 'Export' }).click();
  await expect(page.getByRole('menuitem', { name: /\.html/ })).toBeDisabled();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: /CSL-JSON/ }).click(),
  ]);
  expect(JSON.parse(readFileSync((await file.path()) as string, 'utf8'))).toHaveLength(1);
});

test('Chicago offers both notes on every copy; after a note is copied the source defaults to Short, after a reload too', async ({
  page,
}) => {
  await project(page);
  await setStyle(page, 'Chicago 17 notes');
  const short = await copyNote(page, 'Copy with short note');
  const full = await copyNote(page, 'Copy with full note');
  expect(short.text).toBe('“Salt.”\n\nHale, The Salt Box.');
  expect(full.text).toMatch(/^“Salt\.”\n\nHale, The Salt Box \(2019\)\.$/);
  await page.reload();
  await nav(page, 'Sources');
  const hale = await openSource(page, 'The Salt Box');
  await expect(hale.getByLabel('Short note')).toBeChecked();
  await expect(hale.locator('[data-mode=noteShort]')).toBeVisible();
  // a choice made here still wins
  await hale.getByLabel('Short note').uncheck();
  await expect(hale.locator('[data-mode=noteFull]')).toBeVisible();
});

test('a copy that a new source changes says so where it was copied and in the panel, until the new one is copied', async ({
  page,
}) => {
  await project(page);
  expect((await copyNote(page, 'Copy with citation')).text).toBe('“Salt” (Hale).');
  await page.evaluate(() => {
    const h = (window as unknown as W).quotato;
    h.session.write((doc) =>
      h.createSource(doc, { csl: { type: 'book', title: 'Iodine Days', author: [{ family: 'Hale' }] } }),
    );
  });
  await nav(page, 'Bibliography');
  const warning = page.getByRole('complementary').getByRole('region', { name: 'The Salt Box' }).locator('[data-stale]');
  await expect(warning).toContainText('An in-text citation you copied has changed. Paste the new one over it.');
  await expect(warning).toContainText('You copied “(Hale)”. It now reads “(Hale, The Salt Box)”.');

  await nav(page, 'Sources');
  const hale = await openSource(page, 'The Salt Box');
  await expect(hale.locator('[data-stale]')).toContainText('An in-text citation you copied has changed.');
  await page.evaluate(() => {
    delete (window as unknown as W).quotato.lastCopy;
  });
  await hale.locator('[data-stale]').getByRole('button', { name: 'Copy the new one' }).click();
  await page.waitForFunction(() => (window as unknown as W).quotato.lastCopy);
  expect(await page.evaluate(() => (window as unknown as W).quotato.lastCopy?.text)).toBe('(Hale, The Salt Box)');
  await expect(hale.locator('[data-stale]')).toHaveCount(0);
  await nav(page, 'Bibliography');
  await expect(page.getByRole('complementary').locator('[data-stale]')).toHaveCount(0);
});

test('two notes copied from one page warn apart, and a note given a speaker after its copy warns too', async ({
  page,
}) => {
  await project(
    page,
    `for (const quote of ['Pepper.', 'Cumin.']) h.createNote(doc, { sourceId: hale, evidence: { quote, selectors: [], locator: { label: 'page', value: '4' } } });`,
  );
  expect((await copyNote(page, 'Copy with citation', 'Pepper.')).text).toBe('“Pepper” (Hale 4).');
  expect((await copyNote(page, 'Copy with citation', 'Cumin.')).text).toBe('“Cumin” (Hale 4).');
  await page.evaluate(() => {
    const h = (window as unknown as W).quotato;
    h.session.write((doc) => {
      const pepper = h.listNotes(doc).find((n) => n.evidence?.quote === 'Pepper.');
      h.setSpeaker(doc, pepper?.id as string, { name: 'Pope', original: { author: [{ family: 'Pope' }] } });
    });
  });
  await nav(page, 'Bibliography');
  const warnings = page
    .getByRole('complementary')
    .getByRole('region', { name: 'The Salt Box' })
    .locator('[data-stale]');
  await expect(warnings).toHaveCount(1);
  await expect(warnings).toContainText('You copied “(Hale 4)”. It now reads “(Pope qtd. in Hale 4)”.');
  await page.evaluate(() => {
    const h = (window as unknown as W).quotato;
    h.session.write((doc) =>
      h.createSource(doc, { csl: { type: 'book', title: 'Iodine Days', author: [{ family: 'Hale' }] } }),
    );
  });
  await expect(warnings).toHaveCount(2);
  await page.evaluate(() => {
    delete (window as unknown as W).quotato.lastCopy;
  });
  await warnings.first().getByRole('button', { name: 'Copy the new one' }).click();
  await page.waitForFunction(() => (window as unknown as W).quotato.lastCopy);
  expect(await page.evaluate(() => (window as unknown as W).quotato.lastCopy?.text)).toBe(
    '(Pope qtd. in Hale, The Salt Box 4)',
  );
  await expect(warnings).toHaveCount(1);
});

test('a quote someone else said, typed in New note, copies as MLA’s qtd. in and Chicago’s quoted in', async ({
  page,
}) => {
  await project(page);
  await nav(page, 'Notes');
  await page.getByRole('button', { name: 'New note' }).click();
  const sheet = page.locator('dialog[open]').filter({ has: page.getByRole('heading', { name: 'New note' }) });
  await sheet.getByLabel('Source').selectOption({ label: 'The Salt Box' });
  await sheet.getByLabel('Quote', { exact: true }).fill('Separate as the fingers.');
  await sheet.getByLabel('Page of the quote').fill('42');
  await sheet.getByLabel('Their first name').fill('Booker T.');
  await sheet.getByRole('button', { name: 'Add note' }).click();
  await expect(sheet.getByLabel('Their last name')).toBeFocused(); // a first name alone isn't someone yet
  await sheet.getByLabel('Their last name').fill('Washington');
  await sheet.getByLabel('Where they said it').fill('Atlanta Exposition Address');
  await sheet.getByLabel('Year').fill('1895');
  await sheet.getByRole('button', { name: 'Add note' }).click();
  await expect(sheet).toHaveCount(0);

  const card = page.locator('[data-note]').filter({ hasText: 'Separate as the fingers.' });
  await expect(card).toContainText('Booker T. Washington, quoted in Hale 2019, p. 42');
  const copyIt = async (item: string) => {
    await page.evaluate(() => {
      delete (window as unknown as W).quotato.lastCopy;
    });
    await card.getByRole('button', { name: 'Note actions' }).click();
    await page.getByRole('menuitem', { name: item }).click();
    await page.waitForFunction(() => (window as unknown as W).quotato.lastCopy);
    return page.evaluate(() => (window as unknown as W).quotato.lastCopy as { html: string; text: string });
  };
  expect((await copyIt('Copy with citation')).text).toBe(
    '“Separate as the fingers” (Booker T. Washington qtd. in Hale 42).',
  );
  await nav(page, 'Bibliography');
  await setStyle(page, 'Chicago 17 notes');
  await nav(page, 'Notes');
  expect((await copyIt('Copy with full note')).html).toBe(
    '<p>“Separate as the fingers.”</p><p>Booker T. Washington, “Atlanta Exposition Address,” 1895, quoted in Hale, <i>The Salt Box</i> (2019), 42.</p>',
  );
  expect((await copyIt('Copy with short note')).text).toBe(
    '“Separate as the fingers.”\n\nWashington, “Atlanta Exposition Address,” quoted in Hale, The Salt Box, 42.',
  );
});

test('a quote added on Sources can be someone else’s, and its copy there cites them through the source', async ({
  page,
}) => {
  await project(page);
  await nav(page, 'Sources');
  const hale = await openSource(page, 'The Salt Box');
  await hale.getByRole('button', { name: 'Add a quote' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Quote', { exact: true }).fill('A little learning is a dang’rous thing');
  await sheet.getByLabel('Page of the quote').fill('239');
  await sheet.getByLabel('Their first name').fill('Alexander');
  await sheet.getByLabel('Their last name').fill('Pope');
  await sheet.getByRole('button', { name: 'Add note' }).click();
  await expect(sheet).toBeHidden();
  const note = hale.locator('[data-note]').filter({ hasText: 'A little learning' });
  await expect(note).toContainText('Said by Alexander Pope');
  await page.evaluate(() => {
    delete (window as unknown as W).quotato.lastCopy;
  });
  await note.getByRole('button', { name: 'Copy with citation' }).click();
  await page.waitForFunction(() => (window as unknown as W).quotato.lastCopy);
  expect(await page.evaluate(() => (window as unknown as W).quotato.lastCopy?.text)).toBe(
    '“A little learning is a dang’rous thing” (Alexander Pope qtd. in Hale 239).',
  );
});

// VD13: a project in each offered style, with what V6 stores (options, an annotation, roles, an indirect quote, the
// copies it remembers), backs up and comes back the same in a browser with no data.
for (const style of ['MLA 9', 'Chicago 17 notes'] as const) {
  test(`a ${style} project with its bibliography backs up and restores (VD13)`, async ({
    page,
    browser,
    browserName,
  }) => {
    await project(
      page,
      `h.createNote(doc, { sourceId: hale, evidence: { quote: 'Fingers.', selectors: [] }, speaker: { name: 'Booker T. Washington', original: { author: [{ family: 'Washington', given: 'Booker T.' }], title: 'Atlanta Exposition Address' } } });`,
    );
    await setStyle(page, style);
    await page.getByLabel('Annotated (NHD)').check();
    await page.getByLabel('Split primary and secondary').check();
    const panel = page.getByRole('complementary');
    await panel.getByRole('region', { name: 'The Salt Box' }).getByRole('button', { name: 'Primary' }).click();
    await entries(page).filter({ hasText: 'Hale' }).getByRole('button', { name: 'Add an annotation' }).click();
    await page.getByRole('textbox', { name: 'Annotation' }).fill('Dates the first salt.');
    await page.getByRole('button', { name: 'Save' }).click();
    await copyNote(page, style === 'MLA 9' ? 'Copy with citation' : 'Copy with full note');
    await nav(page, 'Bibliography');
    const list = await copy(page);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const summary = () =>
      page.evaluate(() => (window as unknown as { quotato: { summary(): Promise<unknown> } }).quotato.summary());
    const [download] = await Promise.all([page.waitForEvent('download'), backUp(page)]);
    const file = (await download.path()) as string;
    const before = await summary();
    // what's compared holds V6's data: the stub, the remembered copy, the options and the annotation
    expect(JSON.stringify(before)).toMatch(/Atlanta Exposition Address[\s\S]*"copies":\{"[^}]+\}/);
    expect(JSON.stringify(before)).toContain('"bibliography":{"annotated":true,"split":true}');
    expect(JSON.stringify(before)).toContain('Dates the first salt.');

    const fresh = await browser.newContext(
      browserName === 'chromium' ? { permissions: ['clipboard-read', 'clipboard-write'] } : {},
    );
    const b = await fresh.newPage();
    await b.goto('/');
    const [chooser] = await Promise.all([
      b.waitForEvent('filechooser'),
      b.getByRole('button', { name: 'Open a backup' }).click(),
    ]);
    await chooser.setFiles(file);
    await expect(b.getByText('Restored “Iodized salt”.')).toBeVisible();
    await b.getByRole('link', { name: 'Iodized salt' }).click();
    await nav(b, 'Bibliography');
    await expect(b.getByText('Saved', { exact: true })).toBeVisible();
    expect(
      await b.evaluate(() => (window as unknown as { quotato: { summary(): Promise<unknown> } }).quotato.summary()),
    ).toEqual(before);
    await expect(b.getByLabel('Annotated (NHD)')).toBeChecked();
    expect(await copy(b)).toEqual(list);
    await fresh.close();
  });
}

// V9 item 1: an APA project's own copy path, the interview left out of its list, and the VD13 round trip.
test('an APA project copies a quote and its citation, leaves a personal interview out of its list, and backs up and restores equal', async ({
  page,
  browser,
  browserName,
}) => {
  await project(
    page,
    `h.createNote(doc, { sourceId: hale, evidence: { quote: 'Salt is iodized.', selectors: [], locator: { label: 'page', value: '12' } } });
     h.createNote(doc, { sourceId: hale, evidence: { quote: 'Separate as the fingers.', selectors: [], locator: { label: 'page', value: '42' } }, speaker: { name: 'Booker T. Washington', original: { author: [{ family: 'Washington', given: 'Booker T.' }], title: 'Atlanta Exposition Address', issued: { 'date-parts': [[1895]] } } } });
     const talk = h.createSource(doc, { csl: { type: 'interview', genre: 'telephone interview', author: [{ family: 'Johnson', given: 'Matthew' }], interviewer: [{ literal: 'author' }], issued: { 'date-parts': [[2012, 5, 1]] } } });
     h.createNote(doc, { sourceId: talk, evidence: { quote: 'We never locked the doors.', selectors: [] } });`,
  );
  await setStyle(page, 'APA 7');
  await expect(page.getByRole('heading', { level: 2, name: 'References', exact: true })).toBeVisible();
  await expect(entries(page)).toHaveText([
    /Hale\. \(2019\)\. The Salt Box\./,
    /Okafor\. \(n\.d\.\)\. Goiter and the State\./,
  ]);
  const list = await copy(page);
  expect(list.text).toMatch(/^References\n\nHale\. \(2019\)\. The Salt Box\.\n\nOkafor\./);
  expect(list.text).not.toContain('Johnson');
  // left out on purpose, so nothing says the style printed nothing for it
  await expect(page.getByText('The style prints nothing for this source')).toHaveCount(0);

  expect((await copyNote(page, 'Copy with citation', 'Salt is iodized.')).text).toBe(
    '“Salt is iodized” (Hale, 2019, p. 12).',
  );
  expect((await copyNote(page, 'Copy with citation', 'Separate as the fingers.')).text).toBe(
    '“Separate as the fingers” (Washington, 1895, as cited in Hale, 2019, p. 42).',
  );
  expect((await copyNote(page, 'Copy with citation', 'We never locked the doors.')).text).toBe(
    '“We never locked the doors” (M. Johnson, personal communication, May 1, 2012).',
  );

  await nav(page, 'Bibliography');
  const summary = () =>
    page.evaluate(() => (window as unknown as { quotato: { summary(): Promise<unknown> } }).quotato.summary());
  const [download] = await Promise.all([page.waitForEvent('download'), backUp(page)]);
  const file = (await download.path()) as string;
  const before = await summary();
  expect(JSON.stringify(before)).toContain('apa-7');

  const fresh = await browser.newContext(
    browserName === 'chromium' ? { permissions: ['clipboard-read', 'clipboard-write'] } : {},
  );
  const b = await fresh.newPage();
  await b.goto('/');
  const [chooser] = await Promise.all([
    b.waitForEvent('filechooser'),
    b.getByRole('button', { name: 'Open a backup' }).click(),
  ]);
  await chooser.setFiles(file);
  await expect(b.getByText('Restored “Iodized salt”.')).toBeVisible();
  await b.getByRole('link', { name: 'Iodized salt' }).click();
  await nav(b, 'Bibliography');
  await expect(b.getByText('Saved', { exact: true })).toBeVisible();
  expect(
    await b.evaluate(() => (window as unknown as { quotato: { summary(): Promise<unknown> } }).quotato.summary()),
  ).toEqual(before);
  await expect(styleMenu(b)).toHaveAccessibleName('Style: APA 7');
  expect(await copy(b)).toEqual(list);
  await fresh.close();
});

test('an APA title in title case offers sentence case, and the words ticked as names keep their capital', async ({
  page,
}) => {
  await project(
    page,
    `h.createSource(doc, { csl: { type: 'book', title: 'The Souls of Black Folk', author: [{ family: 'Du Bois', given: 'W. E. B.' }], publisher: 'McClurg', issued: { 'date-parts': [[1903]] } }, provenance: { title: 'typed' } });`,
  );
  await setStyle(page, 'APA 7');
  await page.getByRole('button', { name: 'Check my bibliography' }).click();
  const finding = page.locator('[data-finding="Q005"]');
  await expect(finding).toContainText('Every main word in this title has a capital.');
  await expect(finding.getByRole('checkbox')).toHaveCount(3); // Souls, Black, Folk
  await expect(finding.getByRole('group').getByText('Souls', { exact: true })).toBeVisible();
  await finding.getByLabel('Black').check();
  await finding.getByRole('button', { name: 'Change to sentence case' }).click();
  await expect(entries(page).filter({ hasText: 'Du Bois' })).toContainText('The souls of Black folk');
  await expect(finding).toHaveCount(0);
});
