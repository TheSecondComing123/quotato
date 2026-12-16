import { afterAll, expect, test } from 'vitest';
import chicago17 from '../../../fixtures/golden/chicago17.json';
import derived from '../../../fixtures/golden/derived.json';
import mla9 from '../../../fixtures/golden/mla9.json';
import type { CslItem, StyleId } from '../model/types';
import { createCiter, type Locator, type Mode } from './render';

// Decision 0003's "input" causes. The frozen goldens keep their input as written; these are the shapes
// ingest will produce (plan M1 step 3). `undefined` removes a field.
const corrections: Record<string, Record<string, unknown>> = {
  // genre and medium are stored lowercase; the style capitalizes where a sentence starts.
  'chi-griffin-drawing-archive': { medium: 'drawing' },
  'chi-maps-of-liberia-collection': { genre: 'digital collection' },
  'chi-johnson-telephone-interview': { genre: 'telephone interview' },
  // An interview's place goes in archive-place.
  'chi-williams-in-person-interview': { 'event-place': undefined, 'archive-place': 'Omaha, Nebraska' },
  // The holding institution of a recording goes in archive, not publisher.
  'chi-truman-speech-audio': {
    genre: 'speech',
    medium: 'audio file',
    publisher: undefined,
    archive: 'Miller Center for Public Affairs, University of Virginia',
  },
  // A database goes in archive, its accession number in archive_location.
  'chi-gadoua-newspaper-database': { source: undefined, archive: 'Newspapers Source Plus' },
  // A web page's "last modified" date goes in available-date; issued stays the publication date,
  // which this page doesn't give.
  'chi-dyson-website': { issued: undefined, 'available-date': { 'date-parts': [[2020, 8, 20]] } },
};

function item(id: string, input: Record<string, unknown>): CslItem {
  const out: Record<string, unknown> = { ...input, ...corrections[id], id };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out as CslItem;
}

// Golden plain text = golden HTML with tags stripped and entities decoded.
const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"' };
const plain = (html: string) =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&(amp|lt|gt|quot);/g, (_, e: string) => named[e] ?? '');

type Job = { file: string; mode: string; id: string; style: StyleId; item: CslItem; render: Mode; html: string };
const jobs: Job[] = [];
const loc = new Map<Job, Locator>();
function add(job: Job, locator?: Locator) {
  jobs.push(job);
  if (locator) loc.set(job, locator);
}

for (const c of mla9.cases) {
  const it = item(c.id, c.input);
  const base = { file: 'mla9', id: c.id, style: 'mla-9' as const, item: it };
  add({ ...base, mode: 'entry', render: 'entry', html: c.entry });
  if (c.inText) add({ ...base, mode: 'inText', render: 'intext', html: c.inText.html }, c.inText.locator);
}
for (const c of chicago17.cases) {
  const it = item(c.id, c.input);
  const base = { file: 'chicago17', id: c.id, style: 'chicago-17-notes' as const, item: it };
  add({ ...base, mode: 'bibliography', render: 'bibliography', html: c.bibliography });
  if (c.noteFull) add({ ...base, mode: 'noteFull', render: 'noteFull', html: c.noteFull.html }, c.noteFull.locator);
  if (c.noteShort)
    add({ ...base, mode: 'noteShort', render: 'noteShort', html: c.noteShort.html }, c.noteShort.locator);
}
for (const c of derived.cases) {
  const it = item(c.id, c.normalized ?? c.input);
  const mla = { file: 'derived', id: c.id, style: 'mla-9' as const, item: it };
  const chi = { ...mla, style: 'chicago-17-notes' as const };
  add({ ...mla, mode: 'mla.entry', render: 'entry', html: c.mla.entry });
  add({ ...mla, mode: 'mla.inText', render: 'intext', html: c.mla.inText }, c.locator);
  add({ ...chi, mode: 'chi.bibliography', render: 'bibliography', html: c.chicago.bibliography });
  add({ ...chi, mode: 'chi.noteFull', render: 'noteFull', html: c.chicago.noteFull }, c.locator);
  add({ ...chi, mode: 'chi.noteShort', render: 'noteShort', html: c.chicago.noteShort }, c.locator);
}

const citers = {
  'mla-9': createCiter('mla-9'),
  'chicago-17-notes': createCiter('chicago-17-notes'),
  'apa-7': createCiter('apa-7'),
};
const tally = new Map<string, [number, number]>();

test.each(jobs.map((j) => [`${j.file} ${j.id} ${j.mode}`, j] as const))('%s', (_, j) => {
  const key = `${j.file} ${j.mode}`;
  const t = tally.get(key) ?? [0, 0];
  tally.set(key, t);
  t[1]++;
  // Each case is its own project, so other cases can't trigger disambiguation.
  citers[j.style].setItems([j.item]);
  const r = citers[j.style].render(j.item.id, j.render, loc.get(j));
  expect(r).toEqual({ ok: true, value: { html: j.html, text: plain(j.html) } });
  t[0]++;
});

afterAll(() => {
  const rows = [...tally].map(([k, [n, total]]) => `${k}: ${n}/${total}`);
  const pass = [...tally.values()].reduce((a, [n]) => a + n, 0);
  console.log(`${rows.join('\n')}\nall: ${pass}/${jobs.length}`);
});
