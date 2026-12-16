import { createHash } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { frameOf, openInReader, saved } from './anchor';
import { backUp } from './sources';

// V9 scan clips: a region of a scanned page, cropped in the reader frame, transcribed by the student, carried by
// backups like any file. Page 2 of the fixture is a grey rectangle from (72, 72) to (541, 720) on white.
const SCAN = 'packages/fixtures/pdfs/scanned-page.pdf';
const SAYS = 'The “grey” square, ruled in 1931, café-style.';
const GREY_EDGE = 72; // PDF units

type Evidence = {
  quote: string;
  locator?: { value: string };
  blob?: string;
  clip: { page: number; rect: number[]; image: { sha256: string; mime: string; bytes: number; name: string } };
};
type Hook = {
  quotato: {
    session: { doc: unknown; write(f: (doc: unknown) => void): void };
    listNotes(doc: unknown, sourceId?: string): { evidence?: Evidence }[];
    createSource(doc: unknown, init: object): string;
    addBlobRef(doc: unknown, sourceId: string, ref: object): void;
    lastCopy?: { text: string };
    summary(): Promise<unknown>;
  };
};

const projectId = (page: Page) => new URL(page.url()).searchParams.get('id') as string;
const clips = (page: Page) =>
  page.evaluate(() => {
    const q = (window as unknown as Hook).quotato;
    return q.listNotes(q.session.doc).flatMap((n) => (n.evidence?.clip ? [n.evidence] : []));
  });

// The stored bytes, as a backup reads them.
const bytesOf = (page: Page, sha: string) =>
  page.evaluate(
    ({ id, sha }) =>
      new Promise<number[]>((resolve, reject) => {
        const open = indexedDB.open('quotato-files');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const get = open.result.transaction('blobs').objectStore('blobs').get(`${id}:${sha}`);
          get.onerror = () => reject(get.error);
          get.onsuccess = () => resolve([...new Uint8Array(get.result)]);
        };
      }),
    { id: projectId(page), sha },
  );

// Pixels of a PNG as the browser decodes it.
const pixels = (page: Page, bytes: number[], points: [number, number][]) =>
  page.evaluate(
    async ({ bytes, points }) => {
      const bmp = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
      const canvas = document.createElement('canvas');
      canvas.width = bmp.width;
      canvas.height = bmp.height;
      const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
      ctx.drawImage(bmp, 0, 0);
      return {
        size: [bmp.width, bmp.height],
        at: points.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)]),
      };
    },
    { bytes, points },
  );

async function toScan(page: Page) {
  expect(await openInReader(page, SCAN)).toEqual({ pages: 2 });
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'This page is a picture' })).toBeVisible();
  await expect(frameOf(page).locator('.page[data-page="2"].drawn')).toHaveCount(1);
}

// A drag in the frame, between two points in PDF units on a page.
async function drag(page: Page, pageNo: number, from: [number, number], to: [number, number]) {
  const el = await frameOf(page).evaluate((n) => {
    const r = (document.querySelector(`.page[data-page="${n}"]`) as HTMLElement).getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width };
  }, pageNo);
  const box = (await page.locator('iframe.reader-frame').boundingBox()) as { x: number; y: number };
  const px = (u: number) => (u * el.w) / 612;
  await page.mouse.move(box.x + el.x + px(from[0]), box.y + el.y + px(from[1]));
  await page.mouse.down();
  await page.mouse.move(box.x + el.x + px((from[0] + to[0]) / 2), box.y + el.y + px((from[1] + to[1]) / 2), {
    steps: 4,
  });
  await page.mouse.move(box.x + el.x + px(to[0]), box.y + el.y + px(to[1]), { steps: 4 });
  await page.mouse.up();
}

const clipRegion = (page: Page) =>
  page
    .getByRole('status')
    .filter({ hasText: 'This page is a picture' })
    .getByRole('button', { name: 'Clip a region' })
    .click();
const quoteBox = (page: Page) => page.getByLabel('The quote, as it reads on the page');

async function openFile(page: Page, file: string) {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Open a backup' }).click(),
  ]);
  await chooser.setFiles(file);
}

const loaded = (page: Page, alt: string) =>
  expect(page.getByRole('img', { name: alt })).toHaveJSProperty('complete', true);

test.beforeEach(async ({ context, browserName }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
});

test('a clipped region of a scan, with its transcription, shows in Notes and on Read, and comes back byte for byte after a restore in an empty browser', async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  await toScan(page);
  await clipRegion(page);
  await expect(page.getByRole('status').filter({ hasText: 'Drag over the part of the page' })).toBeVisible();
  await expect(page.frameLocator('iframe.reader-frame').locator('body.clipping')).toHaveCount(1);
  // Across the grey rectangle's top left corner, so the crop's origin and scale show in its pixels.
  await drag(page, 2, [40, 40], [200, 160]);
  await expect(page.frameLocator('iframe.reader-frame').locator('body.clipping')).toHaveCount(0);
  const preview = page.getByRole('img', { name: 'Clip from page 2' });
  await expect(preview).toBeVisible();
  await quoteBox(page).fill(SAYS);
  await page.getByRole('button', { name: 'Save note' }).click();
  await expect.poll(async () => (await clips(page)).length).toBe(1);
  await saved(page);

  const [note] = await clips(page);
  if (!note) throw new Error('no clip note');
  const { clip, image } = { clip: note.clip, image: note.clip.image };
  expect(note.quote).toBe(SAYS);
  expect(note.locator?.value).toBe('2');
  expect(note.blob).toMatch(/^[0-9a-f]{64}$/); // still the PDF it came from, so a confirmed page numbering reaches it
  expect(clip.page).toBe(2);
  const [x0, y0, x1, y1] = clip.rect as [number, number, number, number];
  for (const [i, v] of [x0, y0, x1, y1].entries())
    expect(Math.abs(v - ([40, 40, 200, 160][i] as number))).toBeLessThan(1.5);
  expect(image).toMatchObject({ mime: 'image/png', name: 'Clip from page 2.png' });

  // The fixed resolution: two pixels a PDF unit, whatever the zoom, and the crop starts where the drag did.
  const stored = await bytesOf(page, image.sha256);
  expect(stored).toHaveLength(image.bytes);
  expect(createHash('sha256').update(Buffer.from(stored)).digest('hex')).toBe(image.sha256);
  const edge = (GREY_EDGE - x0) * 2;
  const top = (GREY_EDGE - y0) * 2;
  const px = await pixels(page, stored, [
    [Math.floor(edge) - 4, Math.floor(top) + 40],
    [Math.floor(edge) + 4, Math.floor(top) + 40],
    [Math.floor(edge) + 40, Math.floor(top) - 4],
    [Math.floor(edge) + 40, Math.floor(top) + 4],
  ]);
  expect(px.size).toEqual([Math.round((x1 - x0) * 2), Math.round((y1 - y0) * 2)]);
  const [leftOfEdge, rightOfEdge, aboveTop, belowTop] = px.at as number[][];
  for (const white of [leftOfEdge, aboveTop]) for (const c of white as number[]) expect(c).toBeGreaterThan(240);
  for (const grey of [rightOfEdge, belowTop])
    for (const c of grey as number[]) {
      expect(c).toBeGreaterThan(180);
      expect(c).toBeLessThan(220);
    }

  // On Read, the card under the page carries the picture and the transcription.
  const side = page.getByRole('complementary', { name: 'On this page' });
  await expect(side.getByRole('img', { name: 'Clip from page 2' })).toBeVisible();
  await expect(side).toContainText(SAYS);

  // In Notes.
  await page.getByRole('link', { name: /^Notes/ }).click();
  const card = page.locator('[data-note]').filter({ hasText: SAYS });
  await loaded(page, 'Clip from page 2');
  expect(await card.getByRole('img').evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight])).toEqual(
    px.size,
  );

  // Copy and the citation use the transcription.
  await card.getByRole('button', { name: 'Note actions' }).click();
  await page.getByRole('menuitem', { name: 'Copy with citation' }).click();
  await page.waitForFunction(() => (window as unknown as Hook).quotato.lastCopy);
  expect(await page.evaluate(() => (window as unknown as Hook).quotato.lastCopy?.text)).toContain('ruled in 1931');

  // A backup, restored in a browser with nothing in it.
  const before = await page.evaluate(() => (window as unknown as Hook).quotato.summary());
  const [download] = await Promise.all([page.waitForEvent('download'), backUp(page)]);
  const file = await download.path();
  const fresh = await browser.newContext();
  const b = await fresh.newPage();
  await b.goto('/');
  await expect(b.getByText('No projects yet.')).toBeVisible();
  await openFile(b, file);
  await expect(b.getByText('Restored “Reading”.')).toBeVisible();
  await b.getByRole('link', { name: 'Reading' }).click();
  await b.getByRole('link', { name: /^Notes/ }).click();
  await expect(b.getByText('Saved', { exact: true })).toBeVisible();
  expect(await b.evaluate(() => (window as unknown as Hook).quotato.summary())).toEqual(before);
  const [restored] = await clips(b);
  expect(restored).toEqual(note); // the transcription and the clip's page, rectangle and reference, exactly
  expect(await bytesOf(b, image.sha256)).toEqual(stored);
  await loaded(b, 'Clip from page 2');
  await expect(b.locator('[data-note]').filter({ hasText: SAYS })).toHaveCount(1);
  await fresh.close();
});

test('a clip that won’t fit in the backup is refused with the room left, and one that fits is kept', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await toScan(page);
  // A file the project refers to, as large as the backup holds less a sliver. Its bytes are never stored: the room
  // left counts what the references say.
  const phantom = (bytes: number, id = '') =>
    page.evaluate(
      ({ bytes, id }) => {
        const q = (window as unknown as Hook).quotato;
        let made = id;
        q.session.write((doc) => {
          made ||= q.createSource(doc, { csl: { type: 'book', title: 'Phantom' } });
          q.addBlobRef(doc, made, { sha256: 'ab'.repeat(32), mime: 'application/pdf', bytes, name: 'huge.pdf' });
        });
        return made;
      },
      { bytes, id },
    );
  const huge = await phantom(300 * 2 ** 20 - 8000);
  await clipRegion(page);
  await drag(page, 2, [100, 100], [300, 300]);
  const alert = page.getByRole('alert').filter({ hasText: 'There isn’t room for this clip' });
  await expect(alert).toContainText(/\d\.\d MB left/);
  await expect(page.getByRole('img', { name: 'Clip from page 2' })).toHaveCount(0);
  expect(await clips(page)).toEqual([]);

  // Making room (the file removed, as the message says) lets the same clip through.
  await phantom(1, huge);
  await clipRegion(page);
  await drag(page, 2, [100, 100], [300, 300]);
  await expect(page.getByRole('img', { name: 'Clip from page 2' })).toBeVisible();
  await expect(alert).toHaveCount(0);
});
