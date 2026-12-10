import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import {
  coverage,
  frameOf,
  matchesQuote,
  openInReader,
  readerReady,
  saveSelection,
  selectQuote,
  saved as writesSaved,
} from './anchor';

// H2 gate (plan M3 step 6): every frozen passage is found by the harness's own DOM search, selected with
// a real Range, captured and saved; after a reload its highlight must cover the words. Disabled capture
// and missing overlays are misses. Pass: hits / total >= 99% in each browser (D13: no threshold changes).
// A word box counts as covered when the drawn highlight covers at least 90% of it (fixed before the
// first run).
const COVERED = 0.9;
const GATE = 0.99;

interface Passage {
  id: string;
  pdf: string;
  page: number;
  quote: string;
}
const { passages } = JSON.parse(readFileSync('packages/fixtures/passages.json', 'utf8')) as { passages: Passage[] };
const pdfs = [...new Set(passages.map((p) => p.pdf))];

// H2's kill line includes "page text differs between browsers": each report carries this hash per file.
const storedTextHash = (page: Page) =>
  page.evaluate(async () => {
    const q = new URL(location.href).searchParams;
    const db = await new Promise<IDBDatabase>((resolve) => {
      const r = indexedDB.open('quotato-files');
      r.onsuccess = () => resolve(r.result);
    });
    const pages = await new Promise<unknown>((resolve) => {
      const g = db
        .transaction('pagetext')
        .objectStore('pagetext')
        .get(`${q.get('p')}:${q.get('b')}:1`);
      g.onsuccess = () => resolve(g.result);
    });
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(pages)));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  });

test('H2: frozen passages anchor and re-render', async ({ page, browserName }) => {
  test.setTimeout(30 * 60_000);
  const results: { id: string; pdf: string; hit: boolean; reason?: string; cover?: number }[] = [];
  const pageText: Record<string, string> = {}; // sha256 of the stored canonical text, compared across browsers
  for (const pdf of pdfs) {
    const state = await openInReader(page, `packages/fixtures/pdfs/${pdf}`);
    pageText[pdf] = await storedTextHash(page);
    const mine = passages.filter((p) => p.pdf === pdf);
    const saved = new Map<string, string>(); // passage id -> note id
    let notesSaved = 0; // misses with a wrong quote still save a note
    for (const p of mine) {
      const miss = (reason: string) => results.push({ id: p.id, pdf, hit: false, reason });
      if (state.off) {
        miss(`capture off: ${state.off}`);
        continue;
      }
      try {
        if (!(await selectQuote(frameOf(page), p.page, p.quote))) {
          miss('words not found in the text layer');
          continue;
        }
        const note = await saveSelection(page, notesSaved);
        notesSaved++;
        if (note.page !== p.page) miss(`page ${note.page}, expected ${p.page}`);
        else if (!matchesQuote(note.quote, p.quote)) miss(`captured ${JSON.stringify(note.quote)}`);
        else saved.set(p.id, note.id);
      } catch (e) {
        miss(`no capture: ${(e as Error).message.split('\n')[0]}`);
      }
    }
    if (saved.size === 0) continue;
    await writesSaved(page);
    await page.reload();
    await readerReady(page);
    for (const p of mine) {
      const noteId = saved.get(p.id);
      if (!noteId) continue;
      const cover = await coverage(frameOf(page), p.page, p.quote, noteId).catch(() => 0);
      results.push(
        cover >= COVERED
          ? { id: p.id, pdf, hit: true, cover }
          : { id: p.id, pdf, hit: false, reason: cover === 0 ? 'no overlay' : 'overlay short', cover },
      );
    }
  }

  const per = (list: typeof results) => `${list.filter((r) => r.hit).length}/${list.length}`;
  const report = {
    browser: browserName,
    total: per(results),
    pageText,
    perFixture: Object.fromEntries(pdfs.map((pdf) => [pdf, per(results.filter((r) => r.pdf === pdf))])),
    minCover: Math.min(...results.filter((r) => r.hit).map((r) => r.cover as number)),
    misses: results.filter((r) => !r.hit),
  };
  mkdirSync('e2e/results', { recursive: true });
  writeFileSync(`e2e/results/h2-${browserName}.json`, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`H2 ${browserName}`, JSON.stringify(report));
  expect(results).toHaveLength(passages.length);
  expect(results.filter((r) => r.hit).length / results.length).toBeGreaterThanOrEqual(GATE);
});
