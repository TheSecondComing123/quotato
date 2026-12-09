// Test-only: a fetch that answers from recorded lookups. Matches host + path and ignores the query (the
// recordings have no mailto), follows recorded redirects, and rejects anything unrecorded like a
// network failure. Every request, redirect hops included, lands in `calls`.
export type Recording = {
  id: string;
  requests: { url: string; status: number; contentType?: string; location?: string; body?: string }[];
};

export function replay(recordings: Recording[]) {
  const byPath = new Map<string, Recording['requests'][number]>();
  for (const rec of recordings) for (const r of rec.requests) byPath.set(key(new URL(r.url)), r);
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let url = new URL(String(input));
    const headers = Object.fromEntries(new Headers(init?.headers));
    if ((init?.method ?? 'GET') !== 'GET') throw new TypeError(`unexpected ${init?.method}`);
    for (let hop = 0; hop < 5; hop++) {
      calls.push({ url: url.href, headers });
      const r = byPath.get(key(url));
      if (!r) throw new TypeError(`Failed to fetch ${url.href}`);
      if (r.location) {
        url = new URL(r.location, url);
        continue;
      }
      const res = new Response(r.body ?? null, {
        status: r.status,
        headers: r.contentType ? { 'content-type': r.contentType } : {},
      });
      Object.defineProperty(res, 'url', { value: url.href });
      return res;
    }
    throw new TypeError('too many redirects');
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
}

const key = (url: URL) => url.host + url.pathname;
