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
const EXCESS = 0.1; // at most this share of the highlight may lie outside the words (added after review)
const GATE = 0.99;

// sha256 of each fixture's stored canonical page text, identical in all three engines (decision 0009).
// H2's kill line includes "page text differs between browsers", so every browser must produce these.
// A pdf.js or extractor change that moves them is a re-freeze, with the reason in the commit.
const PAGE_TEXT: Record<string, string> = {
  'arxiv-2410.24217-joule-expansion-quantum-gas.pdf':
    '2f164c0eed3394635efa86241a6065f1e4112d9276ca6bfbef5bd5e286dfffdd',
  'arxiv-2412.20407-egyptian-kings-eclipse.pdf': 'c054ea0031d050e60a36f84183608a7916387c8f29e40e514c885620a99a4821',
  'arxiv-2501.15884-galileo-satellite-navigation.pdf':
    '88979fd16224529a3dfe5199b42d8ae64dfceb5e86df6faf55b7ce997fb5d506',
  'crisis-1920-10.pdf': 'bb5874e788a5a163515fb6102683f4eb269e397e3fb41c21b201b8b30d959487',
  'souls-of-black-folk-1903.pdf': '08fb31b299ab6f57f71ed29a0e2408e278525f9754aa993dfe381b988484f96d',
  'us-reports-347-483-brown-v-board.pdf': '289a48677627d3ecdc1d9b291316cd8a3c776f13a1672ebfac952bdf891af558',
};

interface Passage {
  id: string;
  pdf: string;
  page: number;
  quote: string;
}
const { passages } = JSON.parse(readFileSync('packages/fixtures/passages.json', 'utf8')) as { passages: Passage[] };
const pdfs = [...new Set(passages.map((p) => p.pdf))];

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
        .get(`${q.get('id')}:${q.get('file')}:1`);
      g.onsuccess = () => resolve(g.result);
    });
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(pages)));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  });

test('H2: frozen passages anchor and re-render', async ({ page, browserName }) => {
  test.setTimeout(30 * 60_000);
  const results: { id: string; pdf: string; hit: boolean; reason?: string; cover?: number; excess?: number }[] = [];
  const pageText: Record<string, string> = {}; // sha256 of the stored canonical text, compared across browsers
  for (const pdf of pdfs) {
    const state = await openInReader(page, `packages/fixtures/pdfs/${pdf}`);
    pageText[pdf] = await storedTextHash(page);
    const mine = passages.filter((p) => p.pdf === pdf);
    const saved = new Map<string, string>(); // passage id -> note id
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
        const note = await saveSelection(page);
        if (note.page !== p.page)
          miss(`page ${note.page}, expected ${p.page}: ${JSON.stringify(note.quote.slice(0, 60))}`);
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
      const { cover, excess } = await coverage(frameOf(page), p.page, p.quote, noteId).catch(() => ({
        cover: 0,
        excess: 1,
      }));
      const reason =
        cover === 0 ? 'no overlay' : cover < COVERED ? 'overlay short' : excess > EXCESS ? 'overlay too wide' : '';
      results.push({ id: p.id, pdf, hit: !reason, cover, excess, ...(reason && { reason }) });
    }
  }

  const per = (list: typeof results) => `${list.filter((r) => r.hit).length}/${list.length}`;
  const report = {
    browser: browserName,
    total: per(results),
    pageText,
    perFixture: Object.fromEntries(pdfs.map((pdf) => [pdf, per(results.filter((r) => r.pdf === pdf))])),
    minCover: Math.min(...results.filter((r) => r.hit).map((r) => r.cover as number)),
    maxExcess: Math.max(...results.filter((r) => r.hit).map((r) => r.excess as number)),
    misses: results.filter((r) => !r.hit),
  };
  mkdirSync('e2e/results', { recursive: true });
  writeFileSync(`e2e/results/h2-${browserName}.json`, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`H2 ${browserName}`, JSON.stringify(report));
  expect(pageText).toEqual(PAGE_TEXT);
  expect(results).toHaveLength(passages.length);
  expect(results.filter((r) => r.hit).length / results.length).toBeGreaterThanOrEqual(GATE);
});
