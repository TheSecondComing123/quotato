// /meta (design, Server): turns one pasted URL into one CSL-JSON item through translation-server and
// returns nothing else. Each request logs its status, latency and target host: never a client address or a
// full URL.

export type Config = {
  appOrigin: string;
  upstream: string;
  // The TLS proxy in front: only its X-Forwarded-For is believed.
  trustedProxy: string;
  deadlineMs: number;
  // translation-server can't be stopped per request, so a slot stays taken after the client's deadline,
  // up to this long, while it works: slow pages back up into the queue and its 429s, not out of sight.
  holdMs: number;
  slots: number;
  queue: number;
  perClient: { slots: number; perMinute: number };
  perHostPerMinute: number;
  fetch: typeof fetch;
  now: () => number;
  log: (line: Record<string, unknown>) => void;
};

export type Problem = 'bad-url' | 'origin' | 'limit' | 'busy' | 'timeout' | 'failed' | 'not-found';

type Waiter = { start: () => void; started: boolean };

export function meta(c: Config) {
  let running = 0;
  const waiting: Waiter[] = [];
  const perClient = new Map<string, number>();
  const windows = new Map<string, { start: number; count: number }>();

  const cors = { 'Access-Control-Allow-Origin': c.appOrigin, Vary: 'Origin' };
  const reply = (status: number, body: object, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', ...cors, ...headers },
    });
  const problem = (status: number, error: Problem, headers?: Record<string, string>) =>
    reply(status, { error }, headers);

  // Fixed one-minute windows: a counter per key, dropped when its minute is over.
  function over(key: string, limit: number): number | null {
    const now = c.now();
    let w = windows.get(key);
    if (!w || now - w.start >= 60_000) {
      w = { start: now, count: 0 };
      windows.set(key, w);
    }
    if (w.count >= limit) return Math.ceil((w.start + 60_000 - now) / 1000);
    w.count++;
    return null;
  }
  function sweep() {
    const now = c.now();
    for (const [k, w] of windows) if (now - w.start >= 60_000) windows.delete(k);
  }

  function leave(client: string) {
    const n = (perClient.get(client) ?? 1) - 1;
    if (n) perClient.set(client, n);
    else perClient.delete(client);
  }

  function release(client: string) {
    running--;
    leave(client);
    waiting.shift()?.start();
  }

  async function lookup(url: string, signal: AbortSignal): Promise<{ item: object } | { error: Problem }> {
    const web = await c.fetch(`${c.upstream}/web`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: url,
      signal,
    });
    // 300 is a list of items to choose from, 501 a page no translator handles.
    if (web.status === 300 || web.status === 501) return { error: 'not-found' };
    if (!web.ok) return { error: 'failed' };
    const csl = await c.fetch(`${c.upstream}/export?format=csljson`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: await web.text(),
      signal,
    });
    if (!csl.ok) return { error: 'failed' };
    const [item] = (await csl.json()) as unknown[];
    return item && typeof item === 'object' && !Array.isArray(item) ? { item } : { error: 'not-found' };
  }

  async function handle(req: Request, peer: string): Promise<Response> {
    const path = new URL(req.url).pathname;
    if (path === '/health') return new Response('ok');
    if (path !== '/meta') return new Response(null, { status: 404 });
    if (req.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
    if (req.headers.get('Origin') !== c.appOrigin) return problem(403, 'origin');

    const target = parseTarget(await req.text());
    if (!target) return problem(400, 'bad-url');
    // Node reports an IPv4 peer as IPv4-mapped IPv6 when it listens on both.
    const from = peer.replace(/^::ffff:(?=\d+\.)/i, '');
    const client = clientKey(from === c.trustedProxy ? (lastForwarded(req.headers) ?? from) : from);

    sweep();
    const wait = over(`c:${client}`, c.perClient.perMinute) ?? over(`h:${hostKey(target)}`, c.perHostPerMinute);
    if (wait !== null) return problem(429, 'limit', { 'Retry-After': String(wait) });
    if ((perClient.get(client) ?? 0) >= c.perClient.slots) return problem(429, 'busy', { 'Retry-After': '1' });
    if (running >= c.slots && waiting.length >= c.queue) return problem(429, 'busy', { 'Retry-After': '1' });

    const begun = c.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<'timeout'>((done) => {
      timer = setTimeout(() => done('timeout'), c.deadlineMs);
    });
    perClient.set(client, (perClient.get(client) ?? 0) + 1);
    const waiter: Waiter = { start: () => {}, started: false };
    const slot = new Promise<void>((start) => {
      waiter.start = () => {
        waiter.started = true;
        running++;
        start();
      };
      if (running < c.slots) waiter.start();
      else waiting.push(waiter);
    });
    const work = slot.then(async () => {
      try {
        return await lookup(target.href, AbortSignal.timeout(c.deadlineMs + c.holdMs));
      } catch {
        return { error: 'failed' as const };
      } finally {
        release(client);
      }
    });

    const first = await Promise.race([work, deadline]);
    clearTimeout(timer);
    if (first === 'timeout') {
      // Still queued, it gives its place up; running, it keeps its slot until done or held too long.
      if (!waiter.started) {
        waiting.splice(waiting.indexOf(waiter), 1);
        leave(client);
      }
      c.log({ status: 504, ms: c.now() - begun, host: target.hostname });
      return problem(504, 'timeout');
    }
    const status = 'item' in first ? 200 : first.error === 'not-found' ? 422 : 502;
    c.log({ status, ms: c.now() - begun, host: target.hostname });
    return 'item' in first ? reply(200, first) : problem(status, first.error);
  }

  return handle;
}

// A pasted URL: http or https on its default port, no credentials, at most 2 KB.
export function parseTarget(text: string): URL | null {
  const s = text.trim();
  if (s.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password || url.port || !url.hostname) return null;
  url.hash = '';
  return url;
}

const hostKey = (url: URL) => url.hostname.toLowerCase().replace(/^www\./, '');

// The address the trusted proxy saw is the last one it appended.
function lastForwarded(headers: Headers): string | null {
  return headers.get('X-Forwarded-For')?.split(',').at(-1)?.trim() || null;
}

// IPv6 clients are keyed by their /64: one household or phone gets a whole /64.
export function clientKey(address: string): string {
  const ip = address.replace(/^::ffff:(?=\d+\.)/i, '');
  if (!ip.includes(':')) return ip;
  const [head = '', tail = ''] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const full = ip.includes('::')
    ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
    : left;
  return `${full
    .slice(0, 4)
    .map((h) => Number.parseInt(h || '0', 16).toString(16))
    .join(':')}::/64`;
}
