import { expect, type Frame, type Page, test } from '@playwright/test';
import { frameOf, openInReader, saved, saveSelection, selectQuote } from './anchor';
import { openSource } from './sources';

// V8 step 9, the theme pass: every screen at 1366 × 768 in light, dark and the contrast theme (each from the system
// setting, as students get them), measured as rendered: every visible piece of text against the background it sits
// on, 4.5:1 (3:1 when large), and every icon 3:1. Then forced colours: highlights, their underlines and chips.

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
const QUOTE =
  'In these experiments, a gas is initially confined to a part of a thermally insulated vessel and then allowed to freely expand and fill the entire volume without doing work on its surroundings.';

async function project(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Salt');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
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
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  return new URL(page.url()).searchParams.get('id') as string;
}

type Miss = { text: string; ratio: number; need: number; fg: string; bg: string };
// Computed colours in sRGB: each layer's background composited over the ones under it.
const measure = (page: Page) =>
  page.evaluate(() => {
    const rgba = (c: string) => {
      const m = c.match(/rgba?\(([\d.]+),? ([\d.]+),? ([\d.]+)(?:,? \/? ?([\d.]+))?\)/);
      return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])] : undefined;
    };
    const over = (top: number[], under: number[]) => {
      const a = top[3] as number;
      return [0, 1, 2].map((i) => (top[i] as number) * a + (under[i] as number) * (1 - a)).concat(1);
    };
    const ground = (el: Element | null): number[] => {
      const layers: number[][] = [];
      for (; el; el = el.parentElement) {
        const c = rgba(getComputedStyle(el).backgroundColor);
        if (c && c[3] > 0) layers.push(c);
        if (c && c[3] === 1) break;
      }
      let out = rgba(getComputedStyle(document.documentElement).backgroundColor) ?? [255, 255, 255, 1];
      if (out[3] === 0) out = [255, 255, 255, 1];
      for (const l of layers.reverse()) out = over(l, out);
      return out;
    };
    const lum = (c: number[]) => {
      const [r, g, b] = c.slice(0, 3).map((v) => {
        const s = v / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      }) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: number[], b: number[]) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
      return (hi + 0.05) / (lo + 0.05);
    };
    const misses: { text: string; ratio: number; need: number; fg: string; bg: string }[] = [];
    const check = (el: Element, color: string, need: number, text: string) => {
      const fg = rgba(color);
      if (!fg) return misses.push({ text, ratio: 0, need, fg: color, bg: 'unparsed' });
      const bg = ground(el);
      const r = ratio(over(fg, bg), bg);
      if (r < need)
        misses.push({
          text,
          ratio: Math.round(r * 100) / 100,
          need,
          fg: color,
          bg: `rgb(${bg.slice(0, 3).map(Math.round)})`,
        });
    };
    for (const el of document.body.querySelectorAll('*')) {
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      // WCAG exempts disabled controls; icons are aria-hidden but still have to be seen
      if (el.closest(':disabled, [aria-disabled="true"]')) continue;
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim());
      const s = getComputedStyle(el);
      if (own) {
        const size = Number.parseFloat(s.fontSize);
        const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
        check(el, s.color, large ? 3 : 4.5, (el.textContent ?? '').trim().slice(0, 40));
      }
      if (el.matches('svg.q-icon, .q-icon'))
        check(
          el,
          s.color,
          3,
          `icon in ${el.parentElement?.textContent?.trim().slice(0, 30) || el.parentElement?.getAttribute('aria-label')}`,
        );
    }
    // Increased contrast: what a fill alone leaves edge-less (secondary buttons, the selected source row) draws a ring
    // that is 3:1 on the ground it sits on.
    if (document.documentElement.dataset.theme === 'contrast')
      for (const el of document.body.querySelectorAll('.q-btn--secondary:not(:disabled), .q-source.is-current')) {
        if (!el.checkVisibility()) continue;
        const under = ground(el.parentElement);
        const shadows = getComputedStyle(el).boxShadow.match(/rgba?\([^)]+\)/g) ?? [];
        const best = Math.max(
          0,
          ...shadows.map((c) => {
            const top = rgba(c);
            return top ? ratio(over(top, under), under) : 0;
          }),
        );
        if (best < 3)
          misses.push({
            text: `edge of ${(el.textContent ?? '').trim().slice(0, 30)}`,
            ratio: Math.round(best * 100) / 100,
            need: 3,
            fg: getComputedStyle(el).boxShadow,
            bg: `rgb(${under.slice(0, 3).map(Math.round)})`,
          });
      }
    return misses;
  });

const screens = (id: string) => [
  ['start', '/'],
  ['home', `/p/?id=${id}`],
  ['sources', `/p/sources/?id=${id}`],
  ['notes', `/p/notes/?id=${id}`],
  ['bibliography', `/p/bibliography/?id=${id}`],
  ['print', `/p/print/?id=${id}`],
];

for (const theme of ['light', 'dark', 'contrast'] as const) {
  test(`${theme}: every screen's text and icons clear contrast as rendered`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1366, height: 768 });
    if (theme === 'dark') await page.emulateMedia({ colorScheme: 'dark' });
    if (theme === 'contrast') await page.emulateMedia({ contrast: 'more' });
    const id = await project(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const found: Record<string, Miss[]> = {};
    for (const [name, url] of screens(id)) {
      await page.goto(url as string);
      await expect(
        page.getByText('Saved', { exact: true }).or(page.getByRole('button', { name: 'Print or save as PDF' })),
      ).toBeVisible();
      if (name === 'sources') await openSource(page, 'The Salt Box');
      if (name === 'bibliography') await expect(page.locator('[data-entry]').first()).toBeVisible();
      await page.screenshot({ path: test.info().outputPath(`${theme}-${name}.png`) });
      // The ring check below must have something to look at.
      if (name === 'sources') await expect(page.locator('.q-source.is-current')).toHaveCount(1);
      if (name === 'home') await expect(page.locator('.q-btn--secondary:not(:disabled)').first()).toBeVisible();
      const m = await measure(page);
      if (m.length) found[name as string] = m;
    }
    // Read's toolbar and rail, around a PDF (the page itself is the PDF's colours, not ours).
    await openInReader(page, JOULE);
    const read = await measure(page);
    if (read.length) found.read = read;
    expect(found).toEqual({});
  });
}

// What a system colour computes to here, read from a probe.
const system = (page: Page | Frame, name: string) =>
  page.evaluate((n) => {
    const p = document.createElement('i');
    p.style.color = n;
    document.body.append(p);
    const c = getComputedStyle(p).color;
    p.remove();
    return c;
  }, name);

test('forced colours: highlights are Mark with an underline, selection and edges stay', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.emulateMedia({ forcedColors: 'active' });
  const id = await project(page);
  for (const [name, url] of screens(id)) {
    await page.goto(url as string);
    await expect(
      page.getByText('Saved', { exact: true }).or(page.getByRole('button', { name: 'Print or save as PDF' })),
    ).toBeVisible();
    await page.screenshot({ path: test.info().outputPath(`forced-${name}.png`) });
  }
  await page.goto(`/p/notes/?id=${id}`);
  const mark = await system(page, 'Mark');
  const hl = page.locator('.q-hl').first();
  await expect(hl).toHaveCSS('background-color', mark);
  await expect(hl).toHaveCSS('box-shadow', /inset/);
  await expect(page.getByRole('group', { name: 'Notes by' }).getByRole('button', { name: 'Questions' })).toHaveCSS(
    'outline-color',
    await system(page, 'Highlight'),
  );
  await expect(page.getByRole('link', { name: /^Notes/ })).toHaveCSS('outline-style', 'solid');
  await expect(page.locator('.q-ncard').first()).toHaveCSS('outline-style', 'solid');
  await expect(page.locator('.q-chip').first()).toHaveCSS('outline-style', 'solid');
});

test('forced colours: the reader draws a saved highlight as Mark', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await openInReader(page, JOULE);
  expect(await selectQuote(frameOf(page), 1, QUOTE)).toBe(true);
  const note = await saveSelection(page);
  await saved(page);
  const frame = (await (await page.locator('iframe.reader-frame').elementHandle())?.contentFrame()) as Frame;
  const hl = frameOf(page).locator(`.hl[data-note="${note.id}"]`).first();
  await expect(hl).toHaveCSS('background-color', await system(frame, 'Mark'));
  await expect(hl).toHaveCSS('box-shadow', /inset/);
});

test('reduced motion: nothing on any screen transitions or animates', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const id = await project(page);
  const moving: Record<string, string[]> = {};
  for (const [name, url] of screens(id)) {
    await page.goto(url as string);
    await expect(
      page.getByText('Saved', { exact: true }).or(page.getByRole('button', { name: 'Print or save as PDF' })),
    ).toBeVisible();
    const m = await page.evaluate(() =>
      [...document.querySelectorAll('*')].flatMap((el) => {
        const s = getComputedStyle(el);
        const t =
          s.transitionProperty !== 'none' && s.transitionDuration.split(',').some((d) => Number.parseFloat(d) > 0);
        return t || s.animationName !== 'none' ? [`${el.tagName}.${el.className}`] : [];
      }),
    );
    if (m.length) moving[name as string] = m;
  }
  expect(moving).toEqual({});
});

test('the theme is set before the app loads and follows a change of system setting', async ({ page }) => {
  const html = await (await page.request.get('/')).text();
  expect(html.indexOf('prefers-color-scheme')).toBeGreaterThan(0);
  expect(html.indexOf('prefers-color-scheme')).toBeLessThan(
    html.search(/rel="(stylesheet|modulepreload)"|type="module"/),
  );
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ contrast: 'more' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'contrast');
});

test('the theme the student picks in the project menu beats the system and stays after a reload', async ({ page }) => {
  await project(page);
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'light');
  const pick = async (name: string) => {
    await page.getByRole('button', { name: /Salt/ }).first().click();
    await page.getByRole('menuitemradio', { name }).click();
  };
  await pick('Dark');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await pick('Match my device');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(html).toHaveAttribute('data-theme', 'dark');
});
