import { describe, expect, it } from 'vitest';
import derived from '../../../fixtures/golden/derived.json';
import { createCiter } from '../cite/render';
import { detect, type Identifier } from './detect';
import { asItem } from './hostile';
import { ingest } from './ingest';
import { lookup } from './lookup';
import { parseDate, parseName } from './parse';
import { type Recording, replay } from './replay';

// Vite's glob import; core's tsconfig has no Node or Vite types.
declare global {
  interface ImportMeta {
    glob<T>(pattern: string, opts: { eager: true; import: 'default' }): Record<string, T>;
  }
}

const byFile = import.meta.glob<Recording>('../../../fixtures/recorded/*.json', { eager: true, import: 'default' });
const recordings = Object.values(byFile);
const recording = (file: string) => byFile[`../../../fixtures/recorded/${file}`] as Recording;

async function resolve(id: Identifier, recs = recordings) {
  const { fetch, calls } = replay(recs);
  const r = await lookup(id, fetch);
  return { r, calls, ingested: r.ok ? ingest(r.value.raw, r.value.origin) : r };
}

describe('lookup → ingest, all recordings', () => {
  it('has the 19 recordings', () => expect(recordings).toHaveLength(19));

  it.each(recordings.map((r) => [r.id, r] as const))('%s', async (id, rec) => {
    const identifier = detect(id);
    expect(identifier).not.toBeNull();
    const { r, calls, ingested } = await resolve(identifier as Identifier);
    expect(r.ok && r.value.origin).toBe(
      id.startsWith('10.48550') ? 'datacite' : id.startsWith('10.') ? 'crossref' : 'openlibrary',
    );
    expect(ingested.ok).toBe(true);
    // D17: nothing but Accept, so no request is preflighted.
    for (const c of calls) expect(Object.keys(c.headers).filter((h) => h !== 'accept')).toEqual([]);
    // The recorded chain, minus the language records ingest doesn't need. The ISBN-10 recording starts
    // at /isbn/9780226309958.json instead, since detect() converts to ISBN-13.
    const chain = rec.requests.map((q) => q.url).filter((u) => !u.includes('/languages/'));
    expect(calls.map((c) => c.url)).toEqual(chain);
  });
});

describe('ingest matches derived.json', () => {
  const cases = (derived.cases as { id: string; recorded?: string; normalized?: object }[]).filter((c) => c.recorded);
  it('has the 11 recorded cases', () => expect(cases).toHaveLength(11));

  it.each(cases.map((c) => [c.id, c] as const))('%s', async (_, c) => {
    const { ingested } = await resolve(detect(recording(c.recorded as string).id) as Identifier);
    if (!ingested.ok) throw new Error(ingested.error.code);
    expect(ingested.value.csl).toEqual(c.normalized);
  });
});

// mEDRA, recorded for M1 step 2 (decision 0002 follow-up): Crossref 404, doi.org 302 → data.medra.org.
const medra = import.meta.glob<Recording>('./testdata/*.json', { eager: true, import: 'default' });

describe('mEDRA DOI', () => {
  it('10.1402/14000 resolves through data.medra.org', async () => {
    const { r, calls, ingested } = await resolve({ kind: 'doi', value: '10.1402/14000' }, Object.values(medra));
    expect(r.ok && r.value.origin).toBe('datacite');
    expect(calls.map((c) => c.url)).toEqual([
      'https://api.crossref.org/works/10.1402/14000/transform',
      'https://doi.org/10.1402/14000',
      'https://data.medra.org/10.1402%2F14000',
    ]);
    // Kept as mEDRA sends them: the person as a literal, the en dash in the page range. Publisher and
    // place (a mis-encoded "Societ\ufffd Editrice Il Mulino" and the country code "IT") go, as for any article.
    expect(ingested.ok && ingested.value.csl).toEqual({
      type: 'article-journal',
      author: [{ literal: 'Girolamo Cotroneo' }],
      title: "Rileggendo Camus: 'L'homme revolté' e i nostri anni di piombo",
      'title-short': 'Rileggendo Camus',
      'container-title': 'il Mulino',
      issue: '2',
      page: '203–218',
      issued: { 'date-parts': [[1985]] },
      DOI: '10.1402/14000',
    });
  });
});

describe('lookup failures', () => {
  it('offline: fetch rejects → R001', async () => {
    const offline = (() => Promise.reject(new TypeError('Failed to fetch'))) as typeof fetch;
    expect(await lookup({ kind: 'doi', value: '10.1353/cj.2011.0009' }, offline)).toMatchObject({
      ok: false,
      error: { code: 'R001' },
    });
    expect(await lookup({ kind: 'isbn', value: '9780374500016' }, offline)).toMatchObject({
      ok: false,
      error: { code: 'R001' },
    });
  });

  it('DOI unknown to Crossref and doi.org → R002', async () => {
    const recs: Recording[] = [
      {
        id: '10.9999/nope',
        requests: [
          { url: 'https://api.crossref.org/works/10.9999/nope/transform', status: 404, body: 'Resource not found.' },
          { url: 'https://doi.org/10.9999/nope', status: 404, body: '' },
        ],
      },
    ];
    const { r, calls } = await resolve({ kind: 'doi', value: '10.9999/nope' }, recs);
    expect(r).toMatchObject({ ok: false, error: { code: 'R002' } });
    expect(calls.map((c) => c.url)).toEqual([
      'https://api.crossref.org/works/10.9999/nope/transform',
      'https://doi.org/10.9999/nope',
    ]);
  });

  it('ISBN unknown to Open Library → R002', async () => {
    const recs: Recording[] = [
      {
        id: '9780000000002',
        requests: [
          { url: 'https://openlibrary.org/isbn/9780000000002.json', status: 404, body: '{"error":"notfound"}' },
        ],
      },
    ];
    expect((await resolve({ kind: 'isbn', value: '9780000000002' }, recs)).r).toMatchObject({
      ok: false,
      error: { code: 'R002' },
    });
  });

  it('server error and non-JSON → R003', async () => {
    const recs: Recording[] = [
      { id: 'a', requests: [{ url: 'https://api.crossref.org/works/10.1/a/transform', status: 503, body: 'busy' }] },
      { id: 'b', requests: [{ url: 'https://api.crossref.org/works/10.1/b/transform', status: 200, body: '<html>' }] },
    ];
    expect((await resolve({ kind: 'doi', value: '10.1/a' }, recs)).r).toMatchObject({
      ok: false,
      error: { code: 'R003' },
    });
    expect((await resolve({ kind: 'doi', value: '10.1/b' }, recs)).r).toMatchObject({
      ok: false,
      error: { code: 'R003' },
    });
  });

  it('refuses an author key that would leave openlibrary.org', async () => {
    const edition = { key: '/books/OL1M', title: 'x', authors: [{ key: '@evil.example/a' }] };
    const recs: Recording[] = [
      {
        id: 'x',
        requests: [
          { url: 'https://openlibrary.org/isbn/9780000000002.json', status: 200, body: JSON.stringify(edition) },
        ],
      },
    ];
    const { r, calls } = await resolve({ kind: 'isbn', value: '9780000000002' }, recs);
    expect(r).toMatchObject({ ok: false, error: { code: 'R003' } });
    expect(calls).toHaveLength(1);
  });

  it('puts mailto in the query string, nowhere else', async () => {
    const { fetch, calls } = replay(recordings);
    await lookup({ kind: 'doi', value: '10.1353/cj.2011.0009' }, fetch, { mailto: 'team@example.org' });
    expect(calls[0]).toEqual({
      url: 'https://api.crossref.org/works/10.1353/cj.2011.0009/transform?mailto=team%40example.org',
      headers: { accept: 'application/vnd.citationstyles.csl+json' },
    });
  });
});

describe('ingest', () => {
  it('records provenance for every field', async () => {
    const { ingested } = await resolve({ kind: 'isbn', value: '9780374500016' });
    if (!ingested.ok) throw new Error();
    expect(Object.keys(ingested.value.provenance).sort()).toEqual(Object.keys(ingested.value.csl).sort());
    expect(new Set(Object.values(ingested.value.provenance))).toEqual(new Set(['openlibrary']));
  });

  it('a short title cut through a tag is still clean markup (N4)', () => {
    const r = ingest({ id: 'x', type: 'book', title: '<i>Gone: With</i> the Wind' }, 'crossref');
    expect(r.ok && r.value.csl['title-short']).toBe('<i>Gone</i>');
  });

  it('a date range keeps both ends at one precision (citeproc refuses mixed)', () => {
    const r = ingest({ id: 'x', type: 'article-journal', issued: { 'date-parts': [[2020], [2021, 3]] } }, 'crossref');
    expect(r.ok && r.value.csl.issued).toEqual({ 'date-parts': [[2020], [2021]] });
  });

  it('a range typed or imported is at one precision too, and a free-text one', () => {
    const r = ingest({ type: 'article-journal', issued: { 'date-parts': [[2020, 3], [2021]] } }, 'csljson');
    expect(r.ok && r.value.csl.issued).toEqual({ 'date-parts': [[2020], [2021]] });
    expect(parseDate('March 2020 – 2021')).toEqual({ 'date-parts': [[2020], [2021]] });
    const citer = createCiter('mla-9');
    citer.setItems([asItem(r.ok ? r.value.csl : { type: 'x' })]);
    expect(citer.render('a', 'entry').ok).toBe(true);
  });

  it('sanitizes every string, names and dates included', () => {
    const r = ingest(
      {
        id: 'x',
        type: 'article-journal',
        title: ['<img src=x onerror=alert(1)>Title'],
        author: [{ family: '<svg onload=alert(1)>', given: 'A' }, { name: 'Org &lt;script&gt;.' }],
        issued: { literal: '<b>n.d.' },
        note: { nested: '<script>' },
      },
      'crossref',
    );
    expect(r).toEqual({
      ok: true,
      value: {
        csl: {
          type: 'article-journal',
          title: 'Title',
          author: [{ given: 'A' }, { literal: 'Org &lt;script&gt;' }],
          issued: { literal: '<b>n.d.</b>' },
        },
        provenance: { type: 'crossref', title: 'crossref', author: 'crossref', issued: 'crossref' },
      },
    });
  });

  it('keeps typed CSL-JSON fields, lowercases genre and medium, drops id', () => {
    const r = ingest(
      {
        id: 'x',
        type: 'interview',
        genre: 'Telephone interview',
        medium: 'Drawing',
        'archive-place': 'Saint Paul',
        volume: 3,
      },
      'csljson',
    );
    expect(r.ok && r.value.csl).toEqual({
      type: 'interview',
      genre: 'telephone interview',
      medium: 'drawing',
      'archive-place': 'Saint Paul',
      volume: '3',
    });
  });

  it('stores a number as a string, which Chicago can cite (citeproc throws on a number volume)', () => {
    const r = ingest({ type: 'article-journal', title: 'T', volume: 3, issue: 1.5, DOI: 5 }, 'csljson');
    expect(r.ok && r.value.csl).toMatchObject({ volume: '3', issue: '1.5', DOI: '5' });
    const citer = createCiter('chicago-17-notes');
    citer.setItems([asItem(r.ok ? r.value.csl : { type: 'x' })]);
    expect(citer.render('a', 'noteFull').ok).toBe(true);
  });

  it('reads values that are objects with a toString of their own, as if they were not there', () => {
    const odd = JSON.parse('{"toString":1}');
    const r = ingest({ type: 'book', issued: { 'date-parts': [[odd, 2020]], season: odd } }, 'csljson');
    expect(r.ok && r.value.csl.issued).toEqual({ 'date-parts': [[2020]] });
    const names = [{ key: odd }, { key: 'constructor' }, 'x'];
    const ol = ingest({ isbn: '9780374500016', edition: { authors: names }, authors: {} }, 'openlibrary');
    expect(ol.ok && ol.value.csl.author).toBeUndefined();
  });

  it('a season that is no whole number is left out, which the schema would refuse', () => {
    const r = ingest({ type: 'book', issued: { 'date-parts': [[2020]], season: 1.5 } }, 'csljson');
    expect(r.ok && r.value.csl.issued).toEqual({ 'date-parts': [[2020]] });
  });

  it('a season named like an Object property is a season word, not a property', () => {
    const r = ingest({ type: 'book', issued: { 'date-parts': [[2020]], season: 'constructor' } }, 'csljson');
    expect(r.ok && r.value.csl.issued).toEqual({ 'date-parts': [[2020]], season: 'constructor' });
  });

  it('rejects a record that is not an object or has no type', () => {
    expect(ingest(null, 'crossref')).toMatchObject({ ok: false, error: { code: 'R003' } });
    expect(ingest({ title: 'x' }, 'crossref')).toMatchObject({ ok: false, error: { code: 'R003' } });
    expect(ingest({ edition: 'x' }, 'openlibrary')).toMatchObject({ ok: false, error: { code: 'R003' } });
  });

  it.each([
    ['Aristotle', { literal: 'Aristotle' }],
    ['James R. Grossman', { given: 'James R.', family: 'Grossman' }],
    ['W. E. B. Du Bois', { given: 'W. E. B.', family: 'Du Bois' }],
    ['Vincent van Gogh', { given: 'Vincent', 'non-dropping-particle': 'van', family: 'Gogh' }],
    ['Maria de la Cruz', { given: 'Maria', 'non-dropping-particle': 'de la', family: 'Cruz' }],
    ['Martin Luther King Jr.', { given: 'Martin Luther', family: 'King', suffix: 'Jr.' }],
    ['Du Bois, W. E. B.', { family: 'Du Bois', given: 'W. E. B.' }],
    ['King, Martin Luther, Jr.', { family: 'King', given: 'Martin Luther', suffix: 'Jr.' }],
    ['Carson, Clayborne, 1944-', { family: 'Carson', given: 'Clayborne' }],
    ['  Elie   Wiesel ', { given: 'Elie', family: 'Wiesel' }],
    ['<i>Ann Lee</i>', { given: '<i>Ann</i>', family: 'Lee' }],
    ['Lee, <i>Ann, Jr.</i>', { family: 'Lee', given: '<i>Ann</i>' }],
    // A space inside a tag ("span class") is no word boundary.
    ['Ann <span class="nocase">Lee</span>', { given: 'Ann', family: '<span class="nocase">Lee</span>' }],
    ['<span class="nocase">Lee</span>, Ann', { family: '<span class="nocase">Lee</span>', given: 'Ann' }],
    [
      'Vincent van <span class="nocase">Gogh</span>',
      { given: 'Vincent', 'non-dropping-particle': 'van', family: '<span class="nocase">Gogh</span>' },
    ],
    ['<span class="nocase">Ann Marie</span> Lee', { given: '<span class="nocase">Ann Marie</span>', family: 'Lee' }],
    // A tag over the whole name is cut at the last space like <i>Ann Lee</i> above, and each half is made whole.
    ['<span class="nocase">Ann Marie Lee</span>', { given: '<span class="nocase">Ann Marie</span>', family: 'Lee' }],
    // A tag that never closes is text, so its space still splits.
    ['<span class="nocase', { given: '&lt;span', family: 'class="nocase' }],
  ])('name %s', (input, name) => {
    expect(parseName(input)).toEqual(name);
  });

  it('keeps organization, person and literal names from CSL records', () => {
    const r = ingest(
      {
        type: 'book',
        author: [
          { name: 'Chicago Natural History Museum.' },
          { literal: 'Girolamo Cotroneo' },
          { family: 'De Angelis', given: 'Alessandro', sequence: 'first', affiliation: [] },
          { family: 'Gogh', given: 'Vincent', 'non-dropping-particle': 'van' },
          'Aristotle',
          {},
        ],
      },
      'csljson',
    );
    expect(r.ok && r.value.csl.author).toEqual([
      { literal: 'Chicago Natural History Museum' },
      { literal: 'Girolamo Cotroneo' },
      { family: 'De Angelis', given: 'Alessandro' },
      { family: 'Gogh', given: 'Vincent', 'non-dropping-particle': 'van' },
      { literal: 'Aristotle' },
    ]);
  });

  it.each([
    ['1991', { 'date-parts': [[1991]] }],
    ['1991-02-12', { 'date-parts': [[1991, 2, 12]] }],
    ['February 12, 1991', { 'date-parts': [[1991, 2, 12]] }],
    ['12 Feb. 1991', { 'date-parts': [[1991, 2, 12]] }],
    ['Dec 2011', { 'date-parts': [[2011, 12]] }],
    ['Winter 2011', { 'date-parts': [[2011]], season: 4 }],
    ['Fall 1992', { 'date-parts': [[1992]], season: 3 }],
    ['c. 1856', { 'date-parts': [[1856]], circa: true }],
    ['ca. 1856', { 'date-parts': [[1856]], circa: true }],
    ['[1856?]', { 'date-parts': [[1856]], circa: true }],
    ['1947–1965', { 'date-parts': [[1947], [1965]] }],
    ['1947-65', { 'date-parts': [[1947], [1965]] }],
    ['1954 to 1990', { 'date-parts': [[1954], [1990]] }],
    ['n.d.', undefined],
    ['[n.d.]', undefined],
    ['undated', undefined],
    ['the reign of Userkaf', { literal: 'the reign of Userkaf' }],
    ['1991-13', { literal: '1991-13' }],
  ])('date %s', (input, date) => {
    expect(parseDate(input)).toEqual(date);
  });

  it('cleans CSL date objects: string parts, seasons, circa, raw', () => {
    const r = ingest(
      {
        type: 'manuscript',
        issued: { 'date-parts': [['1856', '3', null]], circa: 'true', season: 'Spring' },
        accessed: { raw: 'Winter 2011' },
        'original-date': { 'date-parts': [[null]] },
        'event-date': { literal: 'n.d.' },
      },
      'csljson',
    );
    expect(r.ok && r.value.csl).toEqual({
      type: 'manuscript',
      issued: { 'date-parts': [[1856, 3]], circa: true, season: 1 },
      accessed: { 'date-parts': [[2011]], season: 4 },
    });
  });
});

// The URL recordings (plan I0.6) served the way apps/server's /meta answers them: the export's first item, or
// 422 for no translator or several items, 502 for any other failure.
type UrlRecording = { id: string; requests: { url: string; status: number; body: string }[] };
const pages = Object.values(
  import.meta.glob<UrlRecording>('../../../fixtures/urls/*.json', { eager: true, import: 'default' }),
);
const META = 'https://meta.test';
function meta(recs: UrlRecording[]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, ...(init && { init }) });
    const rec = recs.find((r) => r.id === init?.body);
    const [web, exp] = rec?.requests ?? [];
    if (!web || web.status === 300 || web.status === 501) return new Response('{"error":"not-found"}', { status: 422 });
    if (web.status !== 200 || !exp) return new Response('{"error":"failed"}', { status: 502 });
    return Response.json({ item: JSON.parse(exp.body)[0] });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

describe('URL lookups through /meta', () => {
  it('has the 24 recordings', () => expect(pages).toHaveLength(24));

  it.each(pages.map((r) => [r.id, r] as const))('%s', async (id, rec) => {
    const identifier = detect(id);
    expect(identifier?.kind).toBe('url');
    const { fetch, calls } = meta(pages);
    const r = await lookup(identifier as Identifier, fetch, { meta: META });
    expect(calls).toEqual([
      { url: `${META}/meta`, init: { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: id } },
    ]);
    if (rec.requests[0]?.status !== 200) return expect(r).toMatchObject({ ok: false, error: { code: 'R003' } });
    const ingested = r.ok ? ingest(r.value.raw, r.value.origin) : r;
    expect(ingested.ok && Object.values(ingested.value.provenance).every((o) => o === 'translator')).toBe(true);
  });

  it('a page with no item is not found; offline is R001; no server configured is R003', async () => {
    const page = { kind: 'url', value: 'https://example.com/a' } as const;
    expect(await lookup(page, meta([]).fetch, { meta: META })).toMatchObject({ ok: false, error: { code: 'R002' } });
    const offline = (() => Promise.reject(new TypeError('Failed to fetch'))) as typeof fetch;
    expect(await lookup(page, offline, { meta: META })).toMatchObject({ ok: false, error: { code: 'R001' } });
    expect(await lookup(page, meta([]).fetch)).toMatchObject({ ok: false, error: { code: 'R003' } });
  });

  it('a reply cut off mid-body is a network failure (R001), not a bad reply', async () => {
    const page = { kind: 'url', value: 'https://example.com/a' } as const;
    const cut = (async () =>
      new Response(
        new ReadableStream({
          start: (c) => {
            c.enqueue(new TextEncoder().encode('{"item":{"ti'));
            c.error(new TypeError('network error'));
          },
        }),
      )) as unknown as typeof fetch;
    expect(await lookup(page, cut, { meta: META })).toMatchObject({ ok: false, error: { code: 'R001' } });
  });
});
