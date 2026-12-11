import { err, ok, type Result } from '../errors';
import type { Origin } from '../model/types';
import { type Identifier, isbn13 } from './detect';

const CSL_JSON = 'application/vnd.citationstyles.csl+json';
const OPEN_LIBRARY = 'https://openlibrary.org';

export type Raw = { raw: unknown; origin: Origin };

export async function lookup(
  id: Identifier,
  fetch: typeof globalThis.fetch,
  opts?: { mailto?: string; meta?: string },
): Promise<Result<Raw>> {
  try {
    if (id.kind === 'url') return await page(id.value, fetch, opts?.meta);
    return id.kind === 'doi' ? await doi(id.value, fetch, opts?.mailto) : await isbn(id.value, fetch);
  } catch (e) {
    return err('R003', String(e));
  }
}

// D8 / D17: only the Accept header (anything else costs a preflight that Crossref and doi.org refuse),
// mailto in the query string.
async function doi(value: string, fetch: typeof globalThis.fetch, mailto?: string): Promise<Result<Raw>> {
  const path = encodeURIComponent(value).replace(/%2F/gi, '/');
  const init = { headers: { Accept: CSL_JSON } };
  const query = mailto ? `?mailto=${encodeURIComponent(mailto)}` : '';
  const crossref = await get(fetch, `https://api.crossref.org/works/${path}/transform${query}`, init);
  if (!crossref.ok) return crossref;
  if (crossref.value.status !== 404) return withOrigin(await body(crossref.value), 'crossref');
  // Not a Crossref DOI: doi.org redirects to its agency's negotiation service (DataCite, mEDRA, ...).
  // ponytail: everything behind doi.org is tagged 'datacite'; Origin has no value for the other agencies.
  const negotiated = await get(fetch, `https://doi.org/${path}`, init);
  if (!negotiated.ok) return negotiated;
  return withOrigin(await body(negotiated.value), 'datacite');
}

// The request chain of @citation-js/plugin-isbn 0.5.0: /isbn/{isbn}.json redirects to the edition, then
// each author record. The plugin can't take an injected fetch, so its requests are reproduced here.
// ponytail: the plugin's language-record fetch is skipped; ingest doesn't use language.
async function isbn(value: string, fetch: typeof globalThis.fetch): Promise<Result<Raw>> {
  if (!isbn13(value)) return err('R003', `not an ISBN: ${value}`);
  const res = await get(fetch, `${OPEN_LIBRARY}/isbn/${value}.json`);
  if (!res.ok) return res;
  const edition = await body(res.value);
  if (!edition.ok) return edition;
  const e = edition.value as { key?: unknown; authors?: unknown };
  if (typeof e?.key !== 'string' || !e.key.startsWith('/books/OL')) return err('R003', 'not an Open Library edition');
  const keys = (Array.isArray(e.authors) ? e.authors : []).map((a: { key?: unknown }) => a?.key);
  // Keys go into a URL; anything but an author key could point the request at another host.
  if (!keys.every((k): k is string => typeof k === 'string' && /^\/authors\/OL\d+A$/.test(k))) {
    return err('R003', 'bad author key');
  }
  const authors: Record<string, unknown> = {};
  for (const r of await Promise.all(keys.map((k) => get(fetch, `${OPEN_LIBRARY}${k}.json`).then(json(k))))) {
    if (!r.ok) return r;
    authors[r.value[0]] = r.value[1];
  }
  return ok({ raw: { isbn: value, edition: e, authors }, origin: 'openlibrary' });
}

// apps/server's /meta: translation-server's first item for the page, or an error. text/plain keeps it a
// simple request, with no preflight.
async function page(value: string, fetch: typeof globalThis.fetch, meta?: string): Promise<Result<Raw>> {
  if (!meta) return err('R003', 'no /meta server');
  const res = await get(fetch, `${meta}/meta`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: value,
  });
  if (!res.ok) return res;
  if (res.value.status === 422) return err('R002', value);
  const b = await body(res.value);
  if (!b.ok) return b;
  const item = (b.value as { item?: unknown })?.item;
  return item ? ok({ raw: item, origin: 'translator' }) : err('R003', 'no item');
}

const json =
  (key: string) =>
  async (r: Result<Response>): Promise<Result<[string, unknown]>> => {
    if (!r.ok) return r;
    const b = await body(r.value);
    return b.ok ? ok([key, b.value]) : b;
  };

// A rejected fetch is a network failure: offline, DNS, CORS, or a CSP block on a redirect hop.
async function get(fetch: typeof globalThis.fetch, url: string, init?: RequestInit): Promise<Result<Response>> {
  try {
    return ok(await fetch(url, init));
  } catch (e) {
    return err('R001', `${url}: ${String(e)}`);
  }
}

async function body(res: Response): Promise<Result<unknown>> {
  if (res.status === 404 || res.status === 410) return err('R002', res.url);
  if (!res.ok) return err('R003', `${res.url}: HTTP ${res.status}`);
  let text: string;
  try {
    text = await res.text();
  } catch (e) {
    return err('R001', `${res.url}: the body stopped: ${String(e)}`); // the connection went mid-body
  }
  try {
    return ok(JSON.parse(text));
  } catch {
    return err('R003', `${res.url}: not JSON`);
  }
}

const withOrigin = (r: Result<unknown>, origin: Origin): Result<Raw> => (r.ok ? ok({ raw: r.value, origin }) : r);
