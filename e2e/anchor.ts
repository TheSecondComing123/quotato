import { expect, type Frame, type Page } from '@playwright/test';
import { addByHand, attach, panel } from './sources';

// H2 harness helpers. They find a passage by searching the text layer's DOM text with their own matching
// rule, never the app's offset mapping, so a bug shared with the app can't pass (plan M3 step 6).

// Matching rule (plan M3 step 6, decision 0004): a line end counts as a space, and a line-end hyphen
// matches both joined ("ther-\nmally" = "thermally") and kept ("quantum-\ndegenerate").
export function quoteSource(quote: string): string {
  const q = quote.normalize('NFKC');
  let out = '';
  for (let i = 0; i < q.length; i++) {
    const c = q[i] as string;
    const next = q[i + 1] ?? '';
    if (/\s/.test(c)) {
      if (!/\s/.test(q[i - 1] ?? '')) out += '\\s+';
      continue;
    }
    out += c === '-' ? '-\\s*' : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (/\p{L}/u.test(c) && /\p{L}/u.test(next)) out += '(?:-\\s*\\n\\s*)?';
  }
  return out;
}

export const matchesQuote = (captured: string, quote: string) =>
  new RegExp(`^${quoteSource(quote)}$`, 'u').test(captured.normalize('NFKC'));

// Scrolls the page into view, waits for its text layer, and selects the quote with a real DOM Range.
// Returns false when the words aren't found.
export async function selectQuote(frame: Frame, pageNo: number, quote: string): Promise<boolean> {
  await frame.evaluate((n) => document.querySelector(`.page[data-page="${n}"]`)?.scrollIntoView(), pageNo);
  // Text spans only: in a tagged PDF the first span is a `markedContent` wrapper, never visible.
  await frame.waitForSelector(`.page[data-page="${pageNo}"] .textLayer span[role="presentation"]`, { timeout: 15_000 });
  return frame.evaluate(
    ({ n, source }) => {
      const layer = document.querySelector(`.page[data-page="${n}"] .textLayer`);
      if (!layer) return false;
      // The layer's text in DOM order: text nodes as NFKC per character, <br> as a line end.
      let s = '';
      const at: { node: Text; start: number; end: number }[] = [];
      const walk = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        if (node instanceof HTMLBRElement) {
          s += '\n';
          at.push(at[at.length - 1] as never);
        } else if (node instanceof Text) {
          let i = 0;
          for (const ch of node.data) {
            for (const c of ch.normalize('NFKC')) {
              s += c;
              at.push({ node, start: i, end: i + ch.length });
            }
            i += ch.length;
          }
        }
      }
      const m = new RegExp(source, 'u').exec(s);
      if (!m) return false;
      const a = at[m.index];
      const b = at[m.index + m[0].length - 1];
      if (!a || !b) return false;
      const range = document.createRange();
      range.setStart(a.node, a.start);
      range.setEnd(b.node, b.end);
      const sel = getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      (window as unknown as { harnessRange: Range }).harnessRange = range;
      return true;
    },
    { n: pageNo, source: quoteSource(quote) },
  );
}

// How well the drawn highlight matches the harness's own range, by sampling points: `cover` is the worst
// word box's share inside the highlight (a grid in each box); `excess` is the share of the highlight's
// painted area outside the words (one 1 px grid over all of it, each point counted once). Points, not
// summed areas: `Range.getClientRects` returns overlapping boxes (a text run and the span it fills).
export async function coverage(
  frame: Frame,
  pageNo: number,
  quote: string,
  noteId: string,
): Promise<{ cover: number; excess: number }> {
  const none = { cover: 0, excess: 1 };
  if (!(await selectQuote(frame, pageNo, quote))) return none;
  await frame.evaluate(() => getSelection()?.removeAllRanges());
  await frame
    .waitForSelector(`.page[data-page="${pageNo}"] .hl[data-note="${noteId}"]`, { timeout: 5_000 })
    .catch(() => null);
  return frame.evaluate(
    ({ n, id, none }) => {
      const big = (r: DOMRect) => r.width >= 0.5 && r.height >= 0.5;
      const range = (window as unknown as { harnessRange: Range }).harnessRange;
      const words = [...range.getClientRects()].filter(big);
      const marks = [...document.querySelectorAll(`.page[data-page="${n}"] .hl[data-note="${id}"]`)]
        .map((e) => e.getBoundingClientRect())
        .filter(big);
      if (!words.length || !marks.length) return none;
      const points = (r: DOMRect) => {
        const out: [number, number][] = [];
        for (let i = 0; i < 8; i++)
          for (let j = 0; j < 3; j++)
            out.push([r.left + ((i + 0.5) / 8) * r.width, r.top + ((j + 0.5) / 3) * r.height]);
        return out;
      };
      const inside = (rs: DOMRect[], [x, y]: [number, number]) =>
        rs.some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
      let cover = 1;
      for (const w of words) {
        const ps = points(w);
        cover = Math.min(cover, ps.filter((p) => inside(marks, p)).length / ps.length);
      }
      const left = Math.min(...marks.map((r) => r.left));
      const top = Math.min(...marks.map((r) => r.top));
      const right = Math.max(...marks.map((r) => r.right));
      const bottom = Math.max(...marks.map((r) => r.bottom));
      let painted = 0;
      let outside = 0;
      for (let x = left + 0.5; x < right; x++)
        for (let y = top + 0.5; y < bottom; y++) {
          if (!inside(marks, [x, y])) continue;
          painted++;
          if (!inside(words, [x, y])) outside++;
        }
      return { cover, excess: painted ? outside / painted : 1 };
    },
    { n: pageNo, id: noteId, none },
  );
}

type Hook = {
  quotato: {
    session: { doc: unknown };
    listNotes(doc: unknown, sourceId: string): { id: string; evidence?: { quote: string; selectors: never[] } }[];
    state(): { pages?: number; off?: string };
  };
};

export const readerFrame = (page: Page) => page.frameLocator('iframe.reader-frame');

export async function readerReady(page: Page) {
  await page.waitForFunction(
    () => {
      const s = (window as unknown as Hook).quotato?.state?.();
      return s && (s.pages || s.off);
    },
    undefined,
    { timeout: 60_000 },
  );
  return page.evaluate(() => (window as unknown as Hook).quotato.state());
}

// Before a reload: the note writes must have reached IndexedDB, as a user waits for them to save.
export const saved = (page: Page) =>
  page.waitForFunction(
    () => (window as unknown as { quotato: { session: { saving: number } } }).quotato.session.saving === 0,
  );

export async function notes(page: Page) {
  return page.evaluate(() => {
    const q = (window as unknown as Hook).quotato;
    const sourceId = new URL(location.href).searchParams.get('source') as string;
    return q.listNotes(q.session.doc, sourceId).map((n) => ({
      id: n.id,
      quote: n.evidence?.quote ?? '',
      page: (n.evidence?.selectors as { type: string; page?: number }[] | undefined)?.find(
        (x) => x.type === 'PageSelector',
      )?.page,
      locator: (n.evidence as unknown as { locator?: { value: string } })?.locator?.value,
    }));
  });
}

// The selection menu for the reader's current selection: a scripted selection is a keyboard one, which
// Enter takes.
export async function openMenu(page: Page) {
  const menu = page.getByRole('menu', { name: 'Save the selected text' });
  await expect(async () => {
    await page.locator('iframe.reader-frame').focus();
    await page.keyboard.press('Enter');
    await expect(menu).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
  return menu;
}

// Saves the reader's current selection as Unsorted, and returns the one note that save added.
export async function saveSelection(page: Page) {
  const before = new Set((await notes(page)).map((n) => n.id));
  await (await openMenu(page)).getByRole('menuitem', { name: 'Unsorted' }).click();
  // By id, not by count: a count that drifts once would misattribute every later note.
  let added: Awaited<ReturnType<typeof notes>> = [];
  await expect
    .poll(
      async () => {
        added = (await notes(page)).filter((n) => !before.has(n.id));
        return added.length;
      },
      { timeout: 15_000 },
    )
    .toBe(1);
  // The reader collapses the saved selection once focus is back; a person can't select again sooner.
  await expect.poll(() => frameOf(page).evaluate(() => getSelection()?.isCollapsed)).toBe(true);
  return added[0] as (typeof added)[number];
}

export const frameOf = (page: Page) => {
  const f = page.frames().find((x) => x.url().endsWith('/reader/'));
  if (!f) throw new Error('no reader frame');
  return f;
};

// New project, one source, one attached PDF, opened in the reader.
// A new project with one source and this file, opened in Read. `openInReader` also waits for the reader.
export async function openUnread(page: Page, pdf: Parameters<typeof attach>[1]) {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  await page.getByLabel('Project title').fill('Reading');
  await page.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/\?id=/);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: /^Sources/ }).click();
  const form = await addByHand(page);
  await form.getByLabel('Title').fill('A source');
  await form.getByRole('button', { name: 'Save source' }).click();
  await attach(page, pdf);
  await panel(page).getByRole('link', { name: 'Read', exact: true }).click();
}

export async function openInReader(page: Page, pdf: string) {
  await openUnread(page, pdf);
  return readerReady(page);
}
