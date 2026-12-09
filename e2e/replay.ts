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
  await context.route(LOOKUP_HOSTS, async (route) => {
    await before?.(route.request().url());
    const hit = replies.get(key(route.request().url()));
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
