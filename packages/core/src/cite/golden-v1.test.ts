import { expect, test } from 'vitest';
import chicago17 from '../../../fixtures/golden/chicago17-v1.json';
import mla9 from '../../../fixtures/golden/mla9-v1.json';
import type { CslItem, StyleId } from '../model/types';
import { createCiter, type Locator, type Mode } from './render';

// The v1 kinds' goldens (plan I0.2, V3 exit). Their inputs were best guesses at what a v1 form writes; where
// V3's forms write something else, `corrections` says what (`undefined` removes a field).
const corrections: Record<string, Record<string, unknown>> = {
  // A database goes in archive (as chi-gadoua-newspaper-database), in both styles.
  'mla-goldman-journal-database': { source: undefined, archive: 'JSTOR' },
  'chi-zacharia-magazine-database': { source: undefined, archive: 'MasterFILE Main Edition' },
  'chi-pegoraro-news-database': { source: undefined, archive: 'LexisNexis Academic' },
  // An archival document's description holds its part and document numbers.
  'mla-hughes-fbi-file': {
    genre: 'FBI file for Langston Hughes, part 4, document no. 100-25776',
    'part-number': undefined,
    number: undefined,
  },
  // A named archival collection goes in archive_collection (as chi-reagan-manuscript-collection); genre and
  // medium lowercase.
  'mla-benton-letter-archive': {
    genre: 'letter',
    medium: 'manuscript',
    'collection-title': undefined,
    archive_collection: 'John Charles Fremont Papers',
  },
  // As mla-benton-letter-archive.
  'mla-moore-letter-in-collection': {
    genre: 'letter',
    'collection-title': undefined,
    archive_collection: 'Bryher Papers',
  },
  // An image's type goes in medium, the organization holding it in archive.
  'chi-argentina-map': {
    genre: undefined,
    medium: 'map',
    publisher: undefined,
    archive: 'Central Intelligence Agency',
  },
  // The date a work was made goes in issued (as the Cameron photograph), the site holding it in archive.
  'mla-bearden-painting-online': {
    'original-date': undefined,
    issued: { 'date-parts': [[1975]] },
    'container-title': undefined,
    archive: 'MOMA',
  },
  // An artifact's type goes in medium, lowercase, in both styles; the museum is already in archive.
  'mla-cameron-photograph-museum': { medium: 'photograph' },
  'chi-cameron-photograph-museum': { medium: 'photograph' },
  'mla-lunch-counter-artifact': { medium: 'artifact' },
  'chi-lunch-counter-artifact': { medium: 'artifact' },
  // As chi-truman-speech-audio: genre and medium lowercase, the holding institution in archive.
  'chi-johnson-speech-video': {
    genre: 'speech',
    medium: 'video file',
    publisher: undefined,
    archive: 'American Presidency Project, University of California, Santa Barbara',
  },
  // A video on a platform: the platform in archive (as a database), the uploader in container-author, the
  // upload date in available-date.
  'mla-sanctuary-film-youtube': { 'container-title': undefined, archive: 'YouTube' },
  // As mla-sanctuary-film-youtube, with no release date; the format in medium, lowercase.
  'chi-history-youtube-video': {
    medium: 'video file',
    'container-title': undefined,
    archive: 'YouTube',
    publisher: undefined,
    'container-author': [{ literal: 'HISTORY' }],
    issued: undefined,
    'available-date': { 'date-parts': [[2019, 3, 8]] },
  },
  // A video's format goes in medium, printed with its length (as chi-johnson-speech-video).
  'chi-beyonce-music-video': { genre: undefined, medium: 'music video' },
  // medium lowercase.
  'chi-stamper-audio-interview': { medium: 'audio' },
};

// Cases not rendering exactly yet: each must still fail, so a fix that lands without leaving this list fails.
const PENDING = new Set<string>([
  // MLA leads with the director here ("Richardson, Tony, director.") and Asteroid City doesn't: the choice is
  // the writer's, and CSL has no field to carry it. "Screenplay by" also has no MLA rendering yet.
  'mla-sanctuary-film-youtube entry',
]);

type Case = { id: string; input: Record<string, unknown> } & Record<string, unknown>;
type Out = { html: string; locator?: Locator };

function item(id: string, input: Record<string, unknown>): CslItem {
  const out: Record<string, unknown> = { ...input, ...corrections[id] };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out as CslItem;
}

const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"' };
const plain = (html: string) =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&(amp|lt|gt|quot);/g, (_, e: string) => named[e] ?? '');

type Job = { key: string; style: StyleId; item: CslItem; render: Mode; out: Out };
const jobs: Job[] = [];
const out = (v: unknown): Out | undefined => (typeof v === 'string' ? { html: v } : (v as Out | undefined));
for (const c of mla9.cases as Case[]) {
  const it = item(c.id, c.input);
  for (const [field, render] of [
    ['entry', 'entry'],
    ['inText', 'intext'],
  ] as const) {
    const o = out(c[field]);
    if (o) jobs.push({ key: `${c.id} ${field}`, style: 'mla-9', item: it, render, out: o });
  }
}
for (const c of chicago17.cases as Case[]) {
  const it = item(c.id, c.input);
  for (const mode of ['bibliography', 'noteFull', 'noteShort'] as const) {
    const o = out(c[mode]);
    if (o) jobs.push({ key: `${c.id} ${mode}`, style: 'chicago-17-notes', item: it, render: mode, out: o });
  }
}

const citers = {
  'mla-9': createCiter('mla-9'),
  'chicago-17-notes': createCiter('chicago-17-notes'),
  'apa-7': createCiter('apa-7'),
};

test.each(jobs.map((j) => [j.key, j] as const))('%s', (_, j) => {
  citers[j.style].setItems([j.item]);
  const r = citers[j.style].render(j.item.id, j.render, j.out.locator);
  const want = { ok: true, value: { html: j.out.html, text: plain(j.out.html) } };
  if (PENDING.has(j.key)) expect(r).not.toEqual(want);
  else expect(r).toEqual(want);
});

test('PENDING names only real cases', () => {
  const keys = new Set(jobs.map((j) => j.key));
  expect([...PENDING].filter((k) => !keys.has(k))).toEqual([]);
});
