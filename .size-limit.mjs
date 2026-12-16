import { readFileSync } from 'node:fs';

// Decision 0020. A first load is what a page downloads before it shows: its entry, its node and every script
// they import, which kit lists as modulepreload links in the page's html. Sizes are gzip, summed per file.
const build = 'apps/web/build';
const preload = /<link href="(?:\.\.?\/)+(_app\/[^"]+\.js)" rel="modulepreload"/g;
const firstLoad = (page) => {
  const files = Array.from(readFileSync(`${build}/${page}`, 'utf8').matchAll(preload), (m) => `${build}/${m[1]}`);
  if (!files.length) throw new Error(`${page} lists no modulepreload links: kit's html changed, fix the pattern`);
  return files;
};

const pages = [
  ['Start', 'index.html', '160 kB'],
  ['project home', 'p/index.html', '155 kB'],
  ['Sources', 'p/sources/index.html', '170 kB'],
  ['Read', 'p/read/index.html', '170 kB'],
  ['Notes', 'p/notes/index.html', '160 kB'],
  ['Bibliography', 'p/bibliography/index.html', '155 kB'],
  ['Print', 'p/print/index.html', '150 kB'],
];

export default [
  ...pages.map(([name, page, limit]) => ({ name: `first load: ${name}`, path: firstLoad(page), limit, gzip: true })),
  {
    name: 'all scripts',
    path: [`${build}/_app/immutable/**/*.js`, `!${build}/_app/immutable/workers/**`],
    limit: '285 kB',
    gzip: true,
  },
  { name: 'cite.worker', path: `${build}/_app/immutable/workers/cite.worker-*.js`, limit: '135 kB', gzip: true },
  { name: 'backup.worker', path: `${build}/_app/immutable/workers/backup.worker-*.js`, limit: '55 kB', gzip: true },
  { name: 'lookup.worker', path: `${build}/_app/immutable/workers/lookup.worker-*.js`, limit: '10 kB', gzip: true },
  { name: 'checks.worker', path: `${build}/_app/immutable/workers/checks.worker-*.js`, limit: '8 kB', gzip: true },
];
