import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { frameOf, openInReader, readerReady, saved } from './anchor';

// UI plan, Read, "Performance to measure before building": 200 highlights over 30 pages, scrolled at full
// speed at 4x CPU throttling, in both themes, before the highlight drawing is settled. Each variant is the
// reader's own drawing with one stylesheet on top; the frame's document scrolls a fixed step every frame,
// so a slow frame shows as a long gap between animation frames.
const SOULS = 'packages/fixtures/pdfs/souls-of-black-folk-1903.pdf';
const RATE = 4;
const RUNS = 6;
const FIRST = 17; // pages 17 to 46 are full pages of text
const PAGES = 30;
const STEP = 60; // px a frame: 3,600 px a second at 60 fps, about three and a half pages

// Each sets its own layer order and blend, so a change to the reader's stylesheet doesn't relabel a variant. The
// first four drew the tints over the ink, as the PoC did; the last is the reader's drawing since then.
// Over the ink with the marks in the canvas's stacking context, so a blend mixes with the ink: a z-index on the layer
// would isolate them.
const OVER = '.page .hl-layer { z-index: auto; } .page .hl { z-index: 2; }';
const DARK = '.page canvas { filter: invert(0.89) hue-rotate(180deg); }';
const VARIANTS: Record<string, string> = {
  'no highlights': '.hl { display: none; }',
  'light, multiply': `${OVER} .hl { mix-blend-mode: multiply; }`,
  'light, tint over the text at 45%': `${OVER} .hl { mix-blend-mode: normal; opacity: 0.45; }`,
  'dark, invert filter and screen': `${OVER} ${DARK} .hl { mix-blend-mode: screen; }`,
  'dark, invert filter, no blend': `${OVER} ${DARK} .hl { mix-blend-mode: normal; opacity: 0.45; }`,
  'light, tints under the ink': '.page .hl-layer { z-index: 0; } .hl { mix-blend-mode: normal; }',
};

test('scrolling 200 highlights over 30 pages at 4x throttling', { tag: '@timing' }, async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'CPU throttling is Chromium-only');
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1366, height: 768 });
  expect(await openInReader(page, SOULS)).toEqual({ pages: 288 });

  // 200 quotes from the pinned extractor's text of those pages, spread down each page.
  const text: string[] = JSON.parse(readFileSync('packages/fixtures/anchoring/pagetext-e1.json', 'utf8'))[
    'souls-of-black-folk-1903.pdf'
  ];
  const quotes = Array.from({ length: 200 }, (_, i) => {
    const n = FIRST + (i % PAGES);
    const t = text[n - 1] as string;
    const slot = Math.floor(i / PAGES); // 0 to 6
    const start = Math.floor((t.length * slot) / 7);
    const end = Math.min(t.length, start + 90 + ((i * 37) % 160));
    return { page: n, start, end, exact: t.slice(start, end) };
  });
  await page.evaluate((quotes) => {
    type Doc = unknown;
    const q = (
      window as unknown as {
        quotato: Record<string, (...a: unknown[]) => unknown> & {
          session: { doc: Doc; write(f: (d: Doc) => void): void };
        };
      }
    ).quotato;
    const sourceId = new URL(location.href).searchParams.get('source') as string;
    const blob = Object.keys((q.readSource(q.session.doc, sourceId) as { blobs: object }).blobs)[0];
    q.session.write((doc) => {
      for (const x of quotes)
        q.createNote(doc, {
          sourceId,
          evidence: {
            quote: x.exact,
            blob,
            selectors: [
              { type: 'PageSelector', page: x.page, extractor: 1 },
              { type: 'TextPositionSelector', start: x.start, end: x.end },
              { type: 'TextQuoteSelector', exact: x.exact, prefix: '', suffix: '' },
            ],
          },
        });
    });
  }, quotes);
  await saved(page);
  await page.reload();
  expect(await readerReady(page)).toEqual({ pages: 288 });
  const frame = frameOf(page);

  // The reader frame runs in the app's process (CDP has no separate session for it), so throttling the page
  // slows both.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: RATE });

  // Variants interleave, their order rotating each round, so drift over the run (caches, the worker warming
  // up) spreads over all of them; the noise between runs is as large as the differences.
  const names = Object.keys(VARIANTS);
  const fps: Record<string, number[]> = Object.fromEntries(names.map((n) => [n, []]));
  let drawn = 0;
  for (let round = 0; round < RUNS; round++) {
    for (let k = 0; k < names.length; k++) {
      const name = names[(k + round) % names.length] as string;
      const r = await frame.evaluate(
        async ({ css, first, pages, step }) => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(css);
          document.adoptedStyleSheets = [sheet];
          const top = (n: number) =>
            (document.querySelector(`.page[data-page="${n}"]`) as HTMLElement).getBoundingClientRect().top + scrollY;
          scrollTo(0, top(first));
          // Let the pages around the start render and draw.
          await new Promise((r) => setTimeout(r, 3000));
          const drawn = document.querySelectorAll('.hl').length;
          const hl = document.querySelector('.hl');
          const mode = hl && getComputedStyle(hl).display !== 'none' ? getComputedStyle(hl).mixBlendMode : 'none';
          const isolated = !!hl?.parentElement && getComputedStyle(hl.parentElement).zIndex !== 'auto';
          const end = top(first + pages);
          const gaps: number[] = [];
          await new Promise<void>((done) => {
            let last = performance.now();
            const frame = (now: number) => {
              gaps.push(now - last);
              last = now;
              if (scrollY >= end - innerHeight) return done();
              scrollBy(0, step);
              requestAnimationFrame(frame);
            };
            requestAnimationFrame(frame);
          });
          gaps.shift();
          return { fps: (gaps.length * 1000) / gaps.reduce((a, b) => a + b, 0), drawn, mode, isolated };
        },
        { css: VARIANTS[name] as string, first: FIRST, pages: PAGES, step: STEP },
      );
      // The variant drew what it's named for.
      expect(r.mode).toBe(/mix-blend-mode: (\w+)/.exec(VARIANTS[name] as string)?.[1] ?? 'none');
      if (r.mode === 'multiply' || r.mode === 'screen') expect(r.isolated).toBe(false);
      fps[name]?.push(r.fps);
      drawn = Math.max(drawn, r.drawn);
    }
  }
  // Mean and a 95% interval (t, n - 1 degrees of freedom).
  const T95: Record<number, number> = { 2: 4.3, 3: 3.18, 4: 2.78, 5: 2.57, 6: 2.45, 7: 2.36, 8: 2.31, 9: 2.26 };
  console.log(`scroll at ${RATE}x, ${RUNS} rounds, ${drawn} highlight boxes near the start`);
  for (const name of names) {
    const xs = fps[name] as number[];
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1));
    const half = ((T95[xs.length - 1] ?? 2) * sd) / Math.sqrt(xs.length);
    console.log(
      `${name.padEnd(36)} ${mean.toFixed(1)} ± ${half.toFixed(1)} fps  (${xs.map((x) => x.toFixed(1)).join(' ')})`,
    );
  }
  expect(drawn).toBeGreaterThan(0);
});
