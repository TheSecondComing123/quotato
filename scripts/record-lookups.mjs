// Records live lookup responses into packages/fixtures/recorded/ for replay in tests.
// Usage: NODE_USE_ENV_PROXY=1 node scripts/record-lookups.mjs <doi-or-isbn-or-url>...
// Follows the app's lookup order (PRD D8): Crossref transform, then doi.org content
// negotiation on a 404; ISBNs go through Open Library the way @citation-js/plugin-isbn does.
// URLs go to a local translation-server (TRANSLATION_SERVER, default http://127.0.0.1:1969):
// /web, then /export as CSL-JSON.
import { mkdirSync, writeFileSync } from 'node:fs';

const out = new URL('../packages/fixtures/recorded/', import.meta.url).pathname;
// Kept apart: tests and e2e replay read recorded/ as the app's DOI and ISBN lookups.
const urlOut = new URL('../packages/fixtures/urls/', import.meta.url).pathname;
const CSL = 'application/vnd.citationstyles.csl+json';

async function get(url, headers = {}) {
  const hops = [];
  for (let i = 0; i < 5; i++) {
    const res = await fetch(url, { headers, redirect: 'manual' });
    const hop = { url, headers, status: res.status, contentType: res.headers.get('content-type') };
    const location = res.headers.get('location');
    if (location && res.status >= 300 && res.status < 400) {
      hops.push({ ...hop, location });
      url = new URL(location, url).href;
      continue;
    }
    hops.push({ ...hop, body: await res.text() });
    return hops;
  }
  throw new Error(`too many redirects: ${url}`);
}

async function recordDoi(doi) {
  const requests = await get(`https://api.crossref.org/works/${doi}/transform`, { Accept: CSL });
  if (requests.at(-1).status === 404) requests.push(...(await get(`https://doi.org/${doi}`, { Accept: CSL })));
  return requests;
}

async function post(url, contentType, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': contentType }, body });
  return { url, method: 'POST', requestBody: body, status: res.status, contentType: res.headers.get('content-type'), body: await res.text() };
}

async function recordUrl(page) {
  const server = process.env.TRANSLATION_SERVER ?? 'http://127.0.0.1:1969';
  const requests = [await post(`${server}/web`, 'text/plain', page)];
  if (requests[0].status === 200) requests.push(await post(`${server}/export?format=csljson`, 'application/json', requests[0].body));
  return requests;
}

async function recordIsbn(isbn) {
  const requests = await get(`https://openlibrary.org/isbn/${isbn}.json`);
  const edition = JSON.parse(requests.at(-1).body);
  for (const key of [...(edition.authors ?? []), ...(edition.languages ?? [])].map((x) => x.key)) {
    requests.push(...(await get(`https://openlibrary.org${key}.json`)));
  }
  return requests;
}

mkdirSync(out, { recursive: true });
mkdirSync(urlOut, { recursive: true });
for (const id of process.argv.slice(2)) {
  const kind = /^https?:\/\//.test(id) ? 'url' : /^[\dX-]{10,17}$/i.test(id) ? 'isbn' : 'doi';
  const requests =
    kind === 'url' ? await recordUrl(id) : kind === 'isbn' ? await recordIsbn(id.replace(/-/g, '')) : await recordDoi(id);
  const name = kind === 'url' ? id.replace(/^https?:\/\/(www\.)?/, '').slice(0, 80) : id;
  const file = `${kind}-${name.replace(/[^\w.-]+/g, '_')}.json`;
  writeFileSync((kind === 'url' ? urlOut : out) + file, `${JSON.stringify({ id, recordedAt: new Date().toISOString(), requests }, null, 2)}\n`);
  console.log(`${file}: ${requests.map((r) => r.status).join(' → ')}`);
}
