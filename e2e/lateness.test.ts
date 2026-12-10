import { chromium, expect, test } from '@playwright/test';
import { frameOf, openInReader, readerReady } from './anchor';

// M3 step 5 / H3: the app's worst main-thread lateness while the reader opens the 288-page book and the
// user scrolls through it, at 6x CPU throttling. Same probe as S1e (decision 0005): a 50 ms setTimeout
// loop on the app's main thread. Raw CDP, as in S1e; Chromium refuses CPU throttling for workers
// ("only supported for pages"), so only the page, which runs the app and the reader frame, is slowed.
const SOULS = 'packages/fixtures/pdfs/souls-of-black-folk-1903.pdf';
const RATE = 6;
const RUNS = 3;
const PORT = 9341;

function cdp(ws: WebSocket) {
  let id = 0;
  const pending = new Map<number, (m: { error?: { message: string }; result?: unknown }) => void>();
  const handlers: ((m: { method: string; params: unknown }) => void)[] = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data as string);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)?.(m);
      pending.delete(m.id);
    } else if (m.method) for (const h of handlers) h(m);
  });
  const send = (method: string, params: object = {}, sessionId?: string) =>
    new Promise<{ error?: { message: string }; result?: unknown }>((res) => {
      pending.set(++id, res);
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  return { send, on: (h: (typeof handlers)[number]) => handlers.push(h) };
}

test(
  'the app stays responsive while the reader opens 288 pages at 6x throttling',
  { tag: '@timing' },
  async ({ browserName }, info) => {
    test.skip(browserName !== 'chromium', 'CPU throttling is Chromium-only');
    test.setTimeout(RUNS * 240_000);
    const runs: { worst: number; openMs: number; throttled: string[] }[] = [];
    for (let i = 0; i < RUNS; i++) {
      const browser = await chromium.launch({ args: [`--remote-debugging-port=${PORT}`] });
      const page = await (await browser.newContext({ baseURL: info.project.use.baseURL as string })).newPage();
      await page.addInitScript(() => {
        if (window !== window.top) return;
        const probe = { worst: 0, start: performance.now() };
        Object.assign(window, { probe });
        let due = performance.now() + 50;
        const tick = () => {
          const now = performance.now();
          probe.worst = Math.max(probe.worst, now - due);
          due = now + 50;
          setTimeout(tick, 50);
        };
        setTimeout(tick, 50);
      });

      const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
      const ws = new WebSocket(webSocketDebuggerUrl);
      await new Promise((r) => ws.addEventListener('open', r));
      const c = cdp(ws);
      const throttled: string[] = [];
      const throttle = async (sessionId: string, type: string) => {
        const r = await c.send('Emulation.setCPUThrottlingRate', { rate: RATE }, sessionId);
        if (!r.error) throttled.push(type);
        await c.send(
          'Target.setAutoAttach',
          { autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
          sessionId,
        );
      };
      c.on(async (m) => {
        if (m.method !== 'Target.attachedToTarget') return;
        const { sessionId, targetInfo } = m.params as { sessionId: string; targetInfo: { type: string } };
        if (targetInfo.type === 'page') return;
        await throttle(sessionId, targetInfo.type);
        await c.send('Runtime.runIfWaitingForDebugger', {}, sessionId);
      });
      await page.goto('/');
      const targets = (await c.send('Target.getTargets')).result as {
        targetInfos: { type: string; targetId: string }[];
      };
      const target = targets.targetInfos.find((t) => t.type === 'page');
      const attached = (await c.send('Target.attachToTarget', { targetId: target?.targetId, flatten: true }))
        .result as {
        sessionId: string;
      };
      await throttle(attached.sessionId, 'page');

      // Opening the reader is a full page load, so the probe above restarts with the read page.
      expect(await openInReader(page, SOULS)).toEqual({ pages: 288 });
      const openMs = await page.evaluate(() => performance.now());
      const frame = frameOf(page);
      for (const n of [2, 40, 100, 160, 220, 288]) {
        await frame.evaluate((k) => document.querySelector(`.page[data-page="${k}"]`)?.scrollIntoView(), n);
        // Pages 284 to 288 are blank: no spans there.
        const ready = n < 284 ? '.textLayer span' : '.textLayer';
        await frame.waitForSelector(`.page[data-page="${n}"] ${ready}`, { state: 'attached', timeout: 60_000 });
      }
      await page.waitForTimeout(1000);
      expect(await readerReady(page)).toEqual({ pages: 288 });
      const worst = await page.evaluate(() => (window as unknown as { probe: { worst: number } }).probe.worst);
      runs.push({ worst: Math.round(worst), openMs: Math.round(openMs), throttled });
      ws.close();
      await browser.close();
    }
    console.log(`lateness at ${RATE}x`, JSON.stringify(runs));
    for (const r of runs) {
      expect(r.throttled).toContain('page');
      expect(r.worst).toBeLessThan(200);
    }
  },
);
