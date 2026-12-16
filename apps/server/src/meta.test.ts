import { describe, expect, it } from 'vitest';
import { type Config, clientKey, meta, parseTarget } from './meta';

const APP = 'https://quotato.example';
const PROXY = '172.30.0.10';
const ITEM = { type: 'webpage', title: 'Nighthawks', URL: 'https://www.artic.edu/artworks/111628/nighthawks' };

type Upstream = (path: string, body: string, signal: AbortSignal) => Promise<Response>;
const found: Upstream = async (path) =>
  path === '/web' ? new Response('[{"itemType":"webpage"}]') : Response.json([ITEM, { title: 'second' }]);

function setUp(upstream: Upstream = found, over: Partial<Config> = {}) {
  const logs: Record<string, unknown>[] = [];
  const handle = meta({
    appOrigin: APP,
    upstream: 'http://ts',
    trustedProxy: PROXY,
    deadlineMs: 60,
    holdMs: 200,
    slots: 4,
    queue: 16,
    perClient: { slots: 2, perMinute: 60 },
    perHostPerMinute: 30,
    fetch: (async (url: string, init: RequestInit) =>
      upstream(new URL(url).pathname, String(init.body), init.signal as AbortSignal)) as typeof fetch,
    now: Date.now,
    log: (l) => logs.push(l),
    ...over,
  });
  const post = (url: string, { peer = PROXY, forwarded = '203.0.113.7', origin = APP } = {}) =>
    handle(
      new Request('http://meta/meta', {
        method: 'POST',
        headers: { Origin: origin, 'X-Forwarded-For': forwarded },
        body: url,
      }),
      peer,
    );
  return { handle, post, logs };
}

const hold = () => {
  let release = () => {};
  const held = new Promise<void>((r) => {
    release = r;
  });
  const upstream: Upstream = async (path, body, signal) => {
    await held;
    return found(path, body, signal);
  };
  return { upstream, release: () => release() };
};

describe('/meta', () => {
  it('returns the first item only, with CORS for the app origin', async () => {
    const res = await setUp().post('https://www.artic.edu/artworks/111628/nighthawks');
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(APP);
    expect(await res.json()).toEqual({ item: ITEM });
  });

  it('refuses other origins, other methods and other paths', async () => {
    const { post, handle } = setUp();
    expect((await post('https://example.com/', { origin: 'https://evil.example' })).status).toBe(403);
    expect((await handle(new Request('http://meta/meta'), PROXY)).status).toBe(405);
    expect((await handle(new Request('http://meta/web', { method: 'POST' }), PROXY)).status).toBe(404);
  });

  it('refuses what isn’t a plain http or https URL', () => {
    for (const bad of [
      'not a url',
      'ftp://example.com/',
      'file:///etc/passwd',
      'https://user:pw@example.com/',
      'http://example.com:8080/',
      'http://127.0.0.1:22/',
      `https://example.com/${'a'.repeat(2100)}`,
    ]) {
      expect(parseTarget(bad), bad).toBeNull();
    }
    expect(parseTarget('  https://example.com/a?b=1#frag ')?.href).toBe('https://example.com/a?b=1');
  });

  it('maps translation-server’s answers', async () => {
    const answer = (web: number, csl?: unknown) =>
      setUp(async (path) => (path === '/web' ? new Response('[]', { status: web }) : Response.json(csl)));
    expect((await (await answer(300).post('https://a.example/')).json()).error).toBe('not-found');
    expect((await answer(501).post('https://a.example/')).status).toBe(422);
    expect((await answer(500).post('https://a.example/')).status).toBe(502);
    expect((await answer(200, []).post('https://a.example/')).status).toBe(422);
    // An item is one record, not a list nor a bare value.
    for (const odd of [[[1, 2]], [1], ['x'], [null]])
      expect((await answer(200, odd).post('https://a.example/')).status).toBe(422);
    const down = setUp(async () => {
      throw new TypeError('fetch failed');
    });
    expect((await (await down.post('https://a.example/')).json()).error).toBe('failed');
  });

  it('logs status, time and host, never the client address or the full URL', async () => {
    const { post, logs } = setUp();
    await post('https://www.artic.edu/artworks/111628/nighthawks?secret=1');
    expect(logs).toEqual([{ status: 200, ms: expect.any(Number), host: 'www.artic.edu' }]);
    expect(JSON.stringify(logs)).not.toMatch(/203\.0\.113\.7|artworks|secret/);
  });

  it('limits each client per minute, and each target host per minute, each on its own', async () => {
    const { post } = setUp(found, { perClient: { slots: 2, perMinute: 5 }, perHostPerMinute: 3 });
    for (let i = 0; i < 5; i++) expect((await post(`https://host${i}.example/`)).status).toBe(200);
    const limited = await post('https://host9.example/');
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: 'limit' });
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0);
    // Three other clients, one request each, reach the same host: the host's limit trips first.
    for (const c of ['198.51.100.1', '198.51.100.2', '198.51.100.3'])
      expect((await post('https://www.same.example/a', { forwarded: c })).status).toBe(200);
    expect((await post('https://same.example/b', { forwarded: '198.51.100.4' })).status).toBe(429);
  });

  it('believes X-Forwarded-For only from the trusted proxy, and only its last entry', async () => {
    const { post } = setUp(found, { perClient: { slots: 2, perMinute: 1 } });
    expect((await post('https://a.example/', { forwarded: '198.51.100.9' })).status).toBe(200);
    // A spoofed first entry changes nothing: the proxy appended the real address last.
    expect((await post('https://b.example/', { forwarded: '192.0.2.1, 198.51.100.9' })).status).toBe(429);
    // Node's IPv4-mapped form of the proxy's address is still the proxy.
    expect((await post('https://e.example/', { peer: `::ffff:${PROXY}`, forwarded: '198.51.100.10' })).status).toBe(
      200,
    );
    expect((await post('https://f.example/', { peer: `::ffff:${PROXY}`, forwarded: '198.51.100.11' })).status).toBe(
      200,
    );
    // Straight from another peer, its header is ignored and the peer is the client.
    expect((await post('https://c.example/', { peer: '172.30.0.99', forwarded: '192.0.2.2' })).status).toBe(200);
    expect((await post('https://d.example/', { peer: '172.30.0.99', forwarded: '192.0.2.3' })).status).toBe(429);
  });

  it('keys IPv6 clients by their /64', () => {
    expect(clientKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(clientKey('2001:0db8:0001:0002:ffff:1:2:3')).toBe('2001:db8:1:2::/64');
    expect(clientKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(clientKey('::ffff:198.51.100.4')).toBe('198.51.100.4');
    expect(clientKey('198.51.100.4')).toBe('198.51.100.4');
    // Too many groups to be an address: a key all the same, not a throw.
    expect(clientKey('1:2:3:4:5:6:7:8:9::1:2')).toBe('1:2:3:4::/64');
  });

  it('answers 429 at once past the queue, and recovers once it drains', async () => {
    const h = hold();
    const { post } = setUp(h.upstream, { slots: 1, queue: 1, deadlineMs: 5000 });
    const a = post('https://a.example/', { forwarded: '198.51.100.1' });
    const b = post('https://b.example/', { forwarded: '198.51.100.2' });
    const started = Date.now();
    const c = await post('https://c.example/', { forwarded: '198.51.100.3' });
    expect(c.status).toBe(429);
    expect(await c.json()).toEqual({ error: 'busy' });
    expect(Date.now() - started).toBeLessThan(50);
    h.release();
    expect((await a).status).toBe(200);
    expect((await b).status).toBe(200);
    expect((await post('https://d.example/', { forwarded: '198.51.100.3' })).status).toBe(200);
  });

  it('caps one client’s requests in flight', async () => {
    const h = hold();
    const { post } = setUp(h.upstream, { deadlineMs: 5000 });
    const two = [post('https://a.example/'), post('https://b.example/')];
    expect((await post('https://c.example/')).status).toBe(429);
    const other = post('https://c.example/', { forwarded: '198.51.100.8' });
    h.release();
    for (const r of await Promise.all([...two, other])) expect(r.status).toBe(200);
  });

  it('answers 504 at the deadline, keeps the slot while translation-server works, and frees it at the hold', async () => {
    const h = hold();
    const { post } = setUp(h.upstream, { slots: 1, queue: 0, deadlineMs: 60, holdMs: 10_000 });
    const started = Date.now();
    const slow = await post('https://slow.example/');
    expect(slow.status).toBe(504);
    expect(Date.now() - started).toBeLessThan(500);
    // The slot is still taken, so the next request is turned away rather than piling up more work.
    expect((await post('https://next.example/', { forwarded: '198.51.100.5' })).status).toBe(429);
    h.release();
    await new Promise((r) => setTimeout(r, 10));
    expect((await post('https://next.example/', { forwarded: '198.51.100.5' })).status).toBe(200);
  });

  it('a request still queued at its deadline gives its place up', async () => {
    const h = hold();
    const { post } = setUp(h.upstream, { slots: 1, queue: 1, deadlineMs: 60, holdMs: 10_000 });
    const first = post('https://a.example/', { forwarded: '198.51.100.1' });
    expect((await post('https://b.example/', { forwarded: '198.51.100.2' })).status).toBe(504);
    // Its place is free again: another can queue behind the running one.
    const third = post('https://c.example/', { forwarded: '198.51.100.3' });
    h.release();
    expect((await first).status).toBe(504);
    expect((await third).status).not.toBe(429);
  });

  it('lets go of a slot translation-server never answers, at the hold', async () => {
    const { post } = setUp(
      (_path, _body, signal) =>
        new Promise((_r, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason));
        }),
      { slots: 1, queue: 0, deadlineMs: 50, holdMs: 100 },
    );
    expect((await post('https://hang.example/')).status).toBe(504);
    await new Promise((r) => setTimeout(r, 200));
    expect((await post('https://next.example/', { forwarded: '198.51.100.5' })).status).not.toBe(429);
  });
});
