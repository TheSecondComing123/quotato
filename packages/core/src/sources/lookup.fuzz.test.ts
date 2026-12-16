import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { detect, type Identifier } from './detect';
import { hostileCsl, hostileString, looseJson } from './hostile';
import { ingest } from './ingest';
import { lookup } from './lookup';

// A property test of a thousand runs takes a second or two alone; the default 5 s is too tight on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const META = 'https://meta.example';
const HOSTS = ['api.crossref.org', 'doi.org', 'openlibrary.org', 'meta.example'];

// encodeURI throws on a lone surrogate; the pasted text may have one, the address a browser would send can't.
const wellFormed = (s: string) =>
  s.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd');

// What a student pastes, as detect reads it: a DOI, an ISBN or a web address with hostile text in it.
const identifier: fc.Arbitrary<Identifier> = fc
  .oneof(
    hostileString.map((s) => `10.1234/${s}`),
    hostileString.map((s) => `https://doi.org/10.1234/${encodeURIComponent(wellFormed(s))}`),
    fc.constantFrom('9780374500016', '0226309959', '014018998X', '978-0-374-50001-6'),
    hostileString.map((s) => `https://example.com/${encodeURI(wellFormed(s))}`),
  )
  .map((t) => detect(t))
  .filter((id): id is Identifier => id !== null);

// A record in the shapes the sources send, wrong in different places.
const edition = fc.record(
  {
    key: fc.oneof(fc.constantFrom('/books/OL1M', '/books/OL2M', '/works/OL1W'), hostileString, looseJson),
    authors: fc.oneof(
      looseJson,
      fc.array(
        fc.oneof(
          fc.record({ key: fc.constantFrom('/authors/OL1A', '/authors/OL2A') }),
          fc.record({ key: fc.oneof(hostileString, looseJson) }, { requiredKeys: [] }),
          looseJson,
        ),
        { maxLength: 3 },
      ),
    ),
    title: looseJson,
    subtitle: looseJson,
    publishers: looseJson,
    publish_date: looseJson,
    contributors: looseJson,
  },
  { requiredKeys: [] },
);
const body = fc.oneof(
  { weight: 2, arbitrary: hostileString },
  { weight: 3, arbitrary: looseJson.map((v) => JSON.stringify(v) ?? 'null') },
  { weight: 3, arbitrary: hostileCsl.map((v) => JSON.stringify(v)) },
  { weight: 2, arbitrary: edition.map((v) => JSON.stringify(v)) },
  { weight: 2, arbitrary: hostileCsl.map((v) => JSON.stringify({ item: v })) },
  { weight: 1, arbitrary: fc.constantFrom('', 'null', '{}', '[]', '[null]', '{"item":null}', '{"item":[]}', '"x"') },
);

type Spec = { kind: 'fail' } | { kind: 'cut' } | { kind: 'answer'; status: number; body: string; contentType: string };
const spec: fc.Arbitrary<Spec> = fc.oneof(
  { weight: 1, arbitrary: fc.constant<Spec>({ kind: 'fail' }) },
  { weight: 1, arbitrary: fc.constant<Spec>({ kind: 'cut' }) },
  {
    weight: 8,
    arbitrary: fc.record({
      kind: fc.constant('answer' as const),
      status: fc.constantFrom(200, 200, 200, 200, 404, 410, 422, 429, 500, 502, 504, 300, 301, 403),
      body,
      contentType: fc.constantFrom('application/json', 'text/html', 'application/vnd.citationstyles.csl+json', ''),
    }),
  },
);

// A fetch that answers each request from the script in turn, and records what was asked.
function scripted(script: Spec[]) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const s = script[calls.length % script.length] as Spec;
    calls.push({ url: String(input), init });
    if (s.kind === 'fail') throw new TypeError('Failed to fetch');
    if (s.kind === 'cut') {
      const stream = new ReadableStream({
        start: (c) => {
          c.error(new Error('the body stopped'));
        },
      });
      return new Response(stream, { status: 200 });
    }
    const empty = [204, 205, 304].includes(s.status);
    const res = new Response(empty ? null : s.body, {
      status: s.status,
      headers: s.contentType ? { 'content-type': s.contentType } : {},
    });
    Object.defineProperty(res, 'url', { value: String(input) });
    return res;
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

describe('lookup, hostile answers', () => {
  it('always settles to a result: ok, or R001 to R003, never an internal error', async () => {
    await fc.assert(
      fc.asyncProperty(
        identifier,
        fc.array(spec, { minLength: 1, maxLength: 4 }),
        fc.option(hostileString, { nil: undefined }),
        async (id, script, mailto) => {
          const { fetch } = scripted(script);
          const r = await lookup(id, fetch, { ...(mailto && { mailto }), meta: META });
          if (r.ok) {
            expect(['crossref', 'datacite', 'openlibrary', 'translator']).toContain(r.value.origin);
            // What came back goes on to ingest, which answers with a result too.
            const ingested = ingest(r.value.raw, r.value.origin);
            if (!ingested.ok) expect(ingested.error.code).toBe('R003');
          } else {
            expect(['R001', 'R002', 'R003']).toContain(r.error.code);
            // lookup's catch-all makes an internal exception an R003 whose detail is its text. The one expected is
            // a DOI with a lone surrogate in it, which can't be put in an address.
            if (r.error.code === 'R003') expect(r.error.detail ?? '').not.toMatch(/(?<!URI)Error/);
          }
        },
      ),
      { numRuns: 1500 },
    );
  });

  it('asks only the three sources and the /meta server, with no header but the ones that need no preflight', async () => {
    await fc.assert(
      fc.asyncProperty(
        identifier,
        fc.array(spec, { minLength: 1, maxLength: 4 }),
        fc.option(hostileString, { nil: undefined }),
        async (id, script, mailto) => {
          const { fetch, calls } = scripted(script);
          await lookup(id, fetch, { ...(mailto && { mailto }), meta: META });
          for (const { url, init } of calls) {
            const u = new URL(url);
            expect(u.protocol).toBe('https:');
            expect(HOSTS).toContain(u.host);
            const headers = Object.keys(Object.fromEntries(new Headers(init?.headers)));
            if (id.kind === 'url') {
              expect([init?.method, headers]).toEqual(['POST', ['content-type']]);
              expect(new Headers(init?.headers).get('content-type')).toBe('text/plain');
            } else {
              expect(init?.method ?? 'GET').toBe('GET');
              expect(headers.filter((h) => h !== 'accept')).toEqual([]);
            }
          }
        },
      ),
      { numRuns: 1500 },
    );
  });
});

describe('lookup, big answers', () => {
  it('a deeply nested or very long record is read and ingested without a stack overflow', async () => {
    const deep = (n: number) => `${'['.repeat(n)}${']'.repeat(n)}`;
    const long = 'a'.repeat(5_000_000);
    const bodies = [
      `{"type":"book","title":${deep(200_000)},"author":${deep(200_000)},"issued":{"date-parts":${deep(200_000)}}}`,
      `{"type":"book","title":"${long}"}`,
      `{"type":"book","title":"${'<'.repeat(300_000)}","author":[${'"a",'.repeat(100_000)}"b"]}`,
    ];
    for (const b of bodies) {
      const start = performance.now();
      const { fetch } = scripted([{ kind: 'answer', status: 200, body: b, contentType: 'application/json' }]);
      const r = await lookup({ kind: 'doi', value: '10.1234/x' }, fetch);
      expect(r.ok).toBe(true);
      if (r.ok) expect(() => ingest(r.value.raw, r.value.origin)).not.toThrow();
      expect(performance.now() - start).toBeLessThan(10_000);
    }
  });
});
