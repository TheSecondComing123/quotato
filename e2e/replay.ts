import { readdirSync, readFileSync } from 'node:fs';
import type { BrowserContext } from '@playwright/test';

type Recording = { id: string; requests: { url: string; status: number; contentType: string; body: string | null }[] };
export const dir = 'packages/fixtures/recorded';
export const recordings: Recording[] = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')));
// Replays recorded lookups; the recordings carry no mailto, so the query string is ignored.
const key = (u: string) => {
  const url = new URL(u);
  return `${url.origin}${decodeURIComponent(url.pathname)}`;
};
// A recorded redirect has no Location; its target is the next request in the same chain.
const replies = new Map(
  recordings.flatMap((r) =>
    r.requests.map(
      (q, i) =>
        [
          key(q.url),
          { ...q, location: q.status >= 300 && q.status < 400 ? r.requests[i + 1]?.url : undefined },
        ] as const,
    ),
  ),
);
const LOOKUP_HOSTS =
  /^https:\/\/(api\.crossref\.org|doi\.org|data\.crosscite\.org|data\.medra\.org|openlibrary\.org)\//;

// `before` can hold a response back, e.g. to keep a lookup in flight.
export async function replay(context: BrowserContext, before?: (url: string) => Promise<void>) {
  // Playwright's WebKit can't fulfill a redirect status, so there the chain is followed here and the
  // last response served. Chromium and Firefox still get each hop, so the CSP sees every host.
  const follow = context.browser()?.browserType().name() === 'webkit';
  await context.route(LOOKUP_HOSTS, async (route) => {
    await before?.(route.request().url());
    let hit = replies.get(key(route.request().url()));
    while (follow && hit?.location) hit = replies.get(key(hit.location));
    return hit
      ? route.fulfill({
          status: hit.status,
          contentType: hit.contentType,
          body: hit.body ?? '',
          headers: { 'access-control-allow-origin': '*', ...(hit.location ? { location: hit.location } : {}) },
        })
      : route.fulfill({ status: 404, body: 'not found' });
  });
}

// The URL recordings (plan I0.6), answered the way apps/server's /meta does: the export's first item, 422
// for no translator or several items, 502 for anything else. `down` makes /meta refuse the connection.
type UrlRecording = { id: string; requests: { status: number; body: string }[] };
const pages: UrlRecording[] = readdirSync('packages/fixtures/urls').map((f) =>
  JSON.parse(readFileSync(`packages/fixtures/urls/${f}`, 'utf8')),
);
export const META = 'http://127.0.0.1:8787/meta';
export async function replayMeta(context: BrowserContext, opts: { down?: () => boolean } = {}) {
  await context.route(META, (route) => {
    if (opts.down?.()) return route.abort('connectionrefused');
    const [web, exp] = pages.find((p) => p.id === route.request().postData())?.requests ?? [];
    const reply = (status: number, body: unknown) =>
      route.fulfill({ status, json: body, headers: { 'access-control-allow-origin': '*' } });
    if (!web || web.status === 300 || web.status === 501) return reply(422, { error: 'not-found' });
    if (web.status !== 200 || !exp) return reply(502, { error: 'failed' });
    return reply(200, { item: JSON.parse(exp.body)[0] });
  });
}
