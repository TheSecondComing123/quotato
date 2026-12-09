// Records live lookup responses into packages/fixtures/recorded/ for replay in tests.
// Usage: NODE_USE_ENV_PROXY=1 node scripts/record-lookups.mjs <doi-or-isbn>...
// Follows the app's lookup order (PRD D8): Crossref transform, then doi.org content
// negotiation on a 404; ISBNs go through Open Library the way @citation-js/plugin-isbn does.
import { mkdirSync, writeFileSync } from 'node:fs';

const out = new URL('../packages/fixtures/recorded/', import.meta.url).pathname;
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

async function recordIsbn(isbn) {
  const requests = await get(`https://openlibrary.org/isbn/${isbn}.json`);
  const edition = JSON.parse(requests.at(-1).body);
  for (const key of [...(edition.authors ?? []), ...(edition.languages ?? [])].map((x) => x.key)) {
    requests.push(...(await get(`https://openlibrary.org${key}.json`)));
  }
  return requests;
}

mkdirSync(out, { recursive: true });
for (const id of process.argv.slice(2)) {
  const isIsbn = /^[\dX-]{10,17}$/i.test(id);
  const requests = isIsbn ? await recordIsbn(id.replace(/-/g, '')) : await recordDoi(id);
  const file = `${isIsbn ? 'isbn' : 'doi'}-${id.replace(/[^\w.-]+/g, '_')}.json`;
  writeFileSync(out + file, `${JSON.stringify({ id, recordedAt: new Date().toISOString(), requests }, null, 2)}\n`);
  console.log(`${file}: ${requests.map((r) => r.status).join(' → ')}`);
}
