import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { type Config, clientKey, meta, parseTarget } from './meta';

// A property test of a thousand runs takes a second or two alone; the default 5 s is too tight on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const APP = 'https://quotato.example';
const PROXY = '172.30.0.10';

// Text a student might paste into the add box, and text nobody would: URLs with every part hostile, pieces
// of URLs joined at random, and any characters at all, lone surrogates included.
const PIECES = [
  'http://',
  'https://',
  'HTTPS://',
  'ftp://',
  'file:///',
  'javascript:',
  'data:text/html,',
  '//',
  'www.',
  'example.com',
  'a.b',
  'xn--nxasmq6b.example',
  'é.example',
  '[::1]',
  '[fe80::1%25eth0]',
  '127.0.0.1',
  '0x7f.1',
  '2130706433',
  'localhost',
  'user:pw@',
  'user@',
  '@',
  ':80',
  ':443',
  ':8080',
  ':',
  '/',
  '\\',
  '/a/b',
  '/%2e%2e/',
  '/../',
  '?',
  '?q=1&r=2',
  '&',
  '#',
  '#frag',
  '%',
  '%00',
  '%zz',
  ' ',
  '\t',
  '\n',
  '\r',
  ' ',
  '\u0000',
  '\ud800',
  '﻿',
  '‮',
  '<script>',
  '"',
  "'",
  '.',
  '..',
  '-',
  '_',
  'a',
  '1',
];
const hostile = fc.oneof(
  { weight: 2, arbitrary: fc.string({ maxLength: 80 }) },
  { weight: 1, arbitrary: fc.string({ unit: 'binary', maxLength: 40 }) },
  { weight: 6, arbitrary: fc.array(fc.constantFrom(...PIECES), { maxLength: 14 }).map((p) => p.join('')) },
  { weight: 3, arbitrary: fc.webUrl({ withFragments: true, withQueryParameters: true }) },
);

describe('parseTarget, hostile text', () => {
  it('never throws, and takes only a plain http or https address with no login, port or fragment', () => {
    fc.assert(
      fc.property(hostile, (s) => {
        const u = parseTarget(s);
        if (!u) return;
        expect(s.trim().length).toBeLessThanOrEqual(2048);
        expect(['http:', 'https:']).toContain(u.protocol);
        expect([u.username, u.password, u.port, u.hash]).toEqual(['', '', '', '']);
        expect(u.hostname).not.toBe('');
        expect(u.href).not.toContain('#');
      }),
      { numRuns: 4000 },
    );
  });

  it('reads the address it gave back as the same address, however the text was padded', () => {
    fc.assert(
      fc.property(hostile, fc.constantFrom('', ' ', '\n', '\t ', '\r\n'), (s, pad) => {
        const u = parseTarget(s);
        expect(parseTarget(`${pad}${s}${pad}`)?.href).toBe(u?.href);
        if (u) expect(parseTarget(u.href)?.href).toBe(u.href);
      }),
      { numRuns: 2000 },
    );
  });

  it('refuses text over 2 KB however good its start', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 2049, maxLength: 3000 }), (s) => {
        expect(parseTarget(`https://example.com/${s}`)).toBeNull();
      }),
      { numRuns: 100 },
    );
  });
});

// The /64 of an address, worked out from its eight groups.
const groups = fc.array(fc.integer({ min: 0, max: 0xffff }), { minLength: 8, maxLength: 8 });
const written = (g: number[], style: 'full' | 'short' | 'padded' | 'upper', zeros: [number, number]) => {
  const hex = (n: number) =>
    style === 'padded'
      ? n.toString(16).padStart(4, '0')
      : style === 'upper'
        ? n.toString(16).toUpperCase()
        : n.toString(16);
  const [from, len] = zeros;
  if (style === 'full' || !len) return g.map(hex).join(':');
  const head = g.slice(0, from).map(hex).join(':');
  const tail = g
    .slice(from + len)
    .map(hex)
    .join(':');
  return `${head}::${tail}`;
};

describe('clientKey', () => {
  it('keys an IPv6 address by its first four groups, however it is written', () => {
    fc.assert(
      fc.property(
        groups,
        fc.constantFrom('full', 'short', 'padded', 'upper'),
        fc.integer({ min: 0, max: 7 }),
        fc.integer({ min: 0, max: 8 }),
        (g, style, from, len) => {
          // "::" stands for a run of zero groups: make the run, then write it that way
          const run = Math.min(len, 8 - from);
          const full = g.map((n, i) => (i >= from && i < from + run ? 0 : n));
          const key = clientKey(written(full, style, [from, run]));
          expect(key).toBe(
            `${full
              .slice(0, 4)
              .map((n) => n.toString(16))
              .join(':')}::/64`,
          );
        },
      ),
      { numRuns: 1500 },
    );
  });

  it('keys an IPv4 address, and an IPv4-mapped one, by the address', () => {
    fc.assert(
      fc.property(fc.ipV4(), (ip) => {
        expect(clientKey(ip)).toBe(ip);
        expect(clientKey(`::ffff:${ip}`)).toBe(ip);
        expect(clientKey(`::FFFF:${ip}`)).toBe(ip);
      }),
      { numRuns: 300 },
    );
  });

  it('never throws, and gives a key to any text', () => {
    fc.assert(
      fc.property(hostile, (s) => {
        expect(typeof clientKey(s)).toBe('string');
      }),
      { numRuns: 2000 },
    );
    expect(typeof clientKey('1:2:3:4:5:6:7:8:9::1:2')).toBe('string');
  });
});

// The /meta handler with a translation-server that answers as it is scripted to.
type Answer = { status: number; body: string } | 'fail';
const csl = fc.oneof(
  fc.constantFrom(
    '[{"type":"webpage","title":"T"}]',
    '[]',
    '[null]',
    '[[1,2]]',
    '[{}]',
    '{}',
    'null',
    '"x"',
    '[1]',
    '',
  ),
  hostile,
  fc
    .array(fc.dictionary(fc.constantFrom('type', 'title', 'URL', '__proto__'), hostile), { maxLength: 2 })
    .map((v) => JSON.stringify(v)),
);
const web: fc.Arbitrary<Answer> = fc.oneof(
  { weight: 4, arbitrary: fc.constant<Answer>({ status: 200, body: '[{"itemType":"webpage"}]' }) },
  { weight: 3, arbitrary: fc.record({ status: fc.constantFrom(200, 300, 301, 404, 500, 501, 503), body: hostile }) },
  { weight: 1, arbitrary: fc.constant<Answer>('fail') },
);
const exported: fc.Arbitrary<Answer> = fc.oneof(
  { weight: 5, arbitrary: fc.record({ status: fc.constant(200), body: csl }) },
  { weight: 2, arbitrary: fc.record({ status: fc.constantFrom(200, 404, 500, 502), body: hostile }) },
  { weight: 1, arbitrary: fc.constant<Answer>('fail') },
);

function setUp(webAnswer: Answer, exportAnswer: Answer, over: Partial<Config> = {}) {
  const logs: Record<string, unknown>[] = [];
  const upstream: { path: string; body: string }[] = [];
  const reply = (a: Answer) => {
    if (a === 'fail') throw new TypeError('fetch failed');
    return new Response([204, 205, 304].includes(a.status) ? null : a.body, { status: a.status });
  };
  const handle = meta({
    appOrigin: APP,
    upstream: 'http://ts',
    trustedProxy: PROXY,
    deadlineMs: 2000,
    holdMs: 2000,
    slots: 4,
    queue: 16,
    perClient: { slots: 100, perMinute: 1_000_000 },
    perHostPerMinute: 1_000_000,
    fetch: (async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      upstream.push({ path, body: String(init.body) });
      return reply(path === '/web' ? webAnswer : exportAnswer);
    }) as typeof fetch,
    now: Date.now,
    log: (l) => logs.push(l),
    ...over,
  });
  return { handle, logs, upstream };
}

const PROBLEMS = ['bad-url', 'origin', 'limit', 'busy', 'timeout', 'failed', 'not-found'];
const latin1 = fc.string({
  unit: fc.integer({ min: 0x20, max: 0xff }).map((n) => String.fromCharCode(n)),
  maxLength: 60,
});
const peer = fc.oneof(fc.constantFrom(PROXY, `::ffff:${PROXY}`), fc.ipV4(), fc.ipV6());

describe('/meta, hostile requests and a hostile translation-server', () => {
  it('answers every request with a status it documents, and a body that is an error name or one item', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('POST', 'POST', 'POST', 'POST', 'POST', 'POST', 'GET', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'),
        fc.constantFrom(
          '/meta',
          '/meta',
          '/meta',
          '/meta',
          '/meta',
          '/health',
          '/web',
          '/',
          '/meta/',
          '//meta',
          '/META',
        ),
        fc.constantFrom(APP, APP, APP, APP, APP, 'https://evil.example', '', 'null', `${APP}/`),
        fc.oneof({ weight: 3, arbitrary: fc.webUrl() }, hostile),
        peer,
        latin1,
        web,
        exported,
        async (method, path, origin, body, from, forwarded, w, e) => {
          const { handle, logs } = setUp(w, e);
          const req = new Request(`http://meta${path}`, {
            method,
            headers: { Origin: origin, 'X-Forwarded-For': forwarded },
            ...(method !== 'GET' && method !== 'OPTIONS' && { body }),
          });
          const res = await handle(req, from);
          expect([200, 400, 403, 404, 405, 422, 429, 502, 504]).toContain(res.status);
          if (path === '/meta' && method === 'POST') {
            expect(res.headers.get('Access-Control-Allow-Origin')).toBe(APP);
            const json = (await res.json()) as Record<string, unknown>;
            if (res.status === 200) {
              expect(Object.keys(json)).toEqual(['item']);
              expect(typeof json.item === 'object' && json.item !== null && !Array.isArray(json.item)).toBe(true);
            } else {
              expect(Object.keys(json)).toEqual(['error']);
              expect(PROBLEMS).toContain(json.error);
            }
          }
          // Each line is a status, a time and a host: never the address of the client or the page.
          for (const line of logs) expect(Object.keys(line).sort()).toEqual(['host', 'ms', 'status']);
        },
      ),
      { numRuns: 1500 },
    );
  });

  it('asks translation-server only for an address it accepted, from the right origin, as the address it read', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(APP, 'https://evil.example', ''), hostile, async (origin, text) => {
        const { handle, upstream } = setUp(
          { status: 200, body: '[{"itemType":"webpage"}]' },
          { status: 200, body: '[{"type":"webpage"}]' },
        );
        const res = await handle(
          new Request('http://meta/meta', { method: 'POST', headers: { Origin: origin }, body: text }),
          '198.51.100.1',
        );
        const target = parseTarget(text);
        if (origin !== APP) {
          expect(res.status).toBe(403);
          expect(upstream).toEqual([]);
        } else if (!target) {
          expect(res.status).toBe(400);
          expect(upstream).toEqual([]);
        } else {
          expect(res.status).toBe(200);
          expect(upstream[0]).toEqual({ path: '/web', body: target.href });
        }
      }),
      { numRuns: 1500 },
    );
  });

  it('never puts the page address or the client address in a log line', async () => {
    await fc.assert(
      fc.asyncProperty(fc.ipV4(), web, exported, async (ip, w, e) => {
        const { handle, logs } = setUp(w, e);
        await handle(
          new Request('http://meta/meta', {
            method: 'POST',
            headers: { Origin: APP, 'X-Forwarded-For': ip },
            body: 'https://www.example.com/zzSECRETzz/page?zzSECRETzz=1',
          }),
          PROXY,
        );
        const logged = JSON.stringify(logs);
        expect(logged).not.toContain('zzSECRETzz');
        expect(logged).not.toContain(ip);
      }),
      { numRuns: 300 },
    );
  });
});
