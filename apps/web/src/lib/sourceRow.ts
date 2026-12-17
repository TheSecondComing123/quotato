import type { ID, Note, Source } from '@quotato/core/model/types';
import { unescapeText } from '@quotato/core/sources/sanitize';
import { strings } from './strings.ts';
import type { IconName } from './ui/icons.ts';

// How a source shows in a list: its kind, its byline and its one status (ui-plan.md, Sources).

const ICONS: Record<string, IconName> = {
  book: 'book-open-text',
  'article-journal': 'article',
  'article-magazine': 'newspaper',
  'article-newspaper': 'newspaper',
  webpage: 'globe-simple',
  interview: 'microphone',
  legal_case: 'scales',
  personal_communication: 'envelope',
  document: 'scroll',
  graphic: 'image',
  map: 'map-trifold',
  motion_picture: 'film-strip',
  speech: 'megaphone',
  collection: 'archive',
};

export const kindOf = (s: Source) => ({
  icon: ICONS[s.csl.type] ?? 'file-text',
  label: strings.kindLabels[s.csl.type] ?? strings.otherKind,
});

type Name = { family?: string; given?: string; literal?: string; suffix?: string; 'non-dropping-particle'?: string };
const name = (p?: Name) => p && (p.literal ?? [p.family, p.given].filter(Boolean).join(', '));

// A stored string as plain words: citeproc's tags dropped and the three escapes undone.
const TAG = /<\/?(?:i|b|sup|sub|span)\b[^>]*>/g;
export const plain = (v: string) => unescapeText(v.replace(TAG, ''));

// A person as you'd say them: given name, particle, family name, suffix. Han, kana and hangul names read family
// name first.
const EASTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const person = (p: Name) =>
  plain(
    p.literal ??
      (EASTERN.test(p.family ?? '') ? [p.family, p.given] : [p.given, p['non-dropping-particle'], p.family, p.suffix])
        .filter(Boolean)
        .join(' '),
  );

// An interview has no title of its own; its person stands in.
export const heading = (s: Source) => {
  const c = s.csl as { title?: string; author?: Name[] };
  return plain(c.title ?? c.author?.[0]?.family ?? c.author?.[0]?.literal ?? strings.untitledSource);
};

// "Hale 2019, The Salt Box": who, when and which, for a place with no room for the whole citation.
export function nameWithTitle(s: Source): string {
  const c = s.csl as {
    title?: string;
    author?: Name[];
    editor?: Name[];
    'container-title'?: string;
    issued?: { 'date-parts'?: number[][] };
  };
  const p = c.author?.[0] ?? c.editor?.[0];
  const by = [p?.family ?? p?.literal ?? c['container-title'], c.issued?.['date-parts']?.[0]?.[0]]
    .filter(Boolean)
    .join(' ');
  return c.title && by ? `${by}, ${c.title}` : c.title || by || heading(s);
}

export function meta(s: Source): string {
  const c = s.csl as {
    author?: Name[];
    editor?: Name[];
    'container-title'?: string;
    issued?: { 'date-parts'?: number[][] };
  };
  const by = name(c.author?.[0]) || name(c.editor?.[0]) || c['container-title'];
  const year = c.issued?.['date-parts']?.[0]?.[0];
  return strings.sourceMeta(
    by && plain(by),
    [kindOf(s).label, year, s.role && strings.roles[s.role]].filter(Boolean).join(', '),
  );
}

type Csl = {
  author?: Name[];
  editor?: Name[];
  'container-title'?: string;
  issued?: { 'date-parts'?: number[][] };
};

// Who made it, as a byline: the authors (else the editors, else the paper or site it ran in), first one named in full.
export function who(s: Source): string {
  const c = s.csl as Csl;
  const people = (c.author?.length ? c.author : c.editor) ?? [];
  const [first, second] = people.map(person);
  if (first === undefined) return plain(c['container-title'] ?? '');
  if (people.length === 1) return first;
  return people.length === 2 ? strings.byTwo(first, second ?? '') : strings.byMany(first, people.length - 1);
}

export const yearOf = (s: Source): number | undefined => (s.csl as Csl).issued?.['date-parts']?.[0]?.[0];

// What a byline says after the names: "1998, book, primary". A list grouped by kind or role leaves out what its
// group header already says.
export const details = (s: Source, omit?: 'kind' | 'role') =>
  [
    yearOf(s),
    omit === 'kind' ? undefined : kindOf(s).label,
    omit === 'role' || !s.role ? undefined : strings.roles[s.role],
  ]
    .filter(Boolean)
    .join(', ');

// Where a source stands, in the order of the work: a citation to fix, then a file to get, then notes to take.
export type Need = 'fix' | 'file' | 'notes' | 'ready';
export const NEEDS: Need[] = ['fix', 'file', 'notes', 'ready'];
export const needOf = (s: Source, notes: number, fix: boolean): Need =>
  fix || s.lookup === 'failed' ? 'fix' : notes > 0 ? 'ready' : Object.keys(s.blobs).length > 0 ? 'notes' : 'file';

export type Status = { text: string; icon: IconName; tone?: 'warn' | 'busy' };

// What a row says about its source's need, when the list isn't already grouped by it.
export function status(s: Source, need: Need): Status | undefined {
  if (s.lookup === 'pending') return { text: strings.lookingItUp, icon: 'magnifying-glass', tone: 'busy' };
  if (need === 'ready') return undefined;
  const icon: IconName = need === 'fix' ? 'warning' : need === 'file' ? 'file-x' : 'file-pdf';
  return { text: strings.sourceStatus[need], icon, ...(need === 'fix' && { tone: 'warn' as const }) };
}

// Everything a list screen needs from one source, worked out once per change to the project: its need, the questions
// its notes sit under, and the plain words to sort and search it by.
export type Info = {
  s: Source;
  title: string;
  who: string;
  year: number | undefined;
  notes: number;
  need: Need;
  file: boolean;
  questions: { id: ID; colour: number }[];
  sortWho: string;
  text: string;
};

// Letters only, lowercase and without accents, so "etienne" finds Étienne.
const bare = (v: string) => v.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
export const words = (v: string) => bare(v).split(/\s+/).filter(Boolean);

export function infoOf(s: Source, notes: number, questions: Info['questions'], fix: boolean): Info {
  const c = s.csl as Csl;
  const people = [...(c.author ?? []), ...(c.editor ?? [])];
  const title = heading(s);
  const year = yearOf(s);
  const first = (c.author?.[0] ?? c.editor?.[0]) as Name | undefined;
  return {
    s,
    title,
    who: who(s),
    year,
    notes,
    need: needOf(s, notes, fix),
    file: Object.keys(s.blobs).length > 0,
    questions,
    sortWho: bare(plain(first?.family ?? first?.literal ?? c['container-title'] ?? title)),
    text: bare([title, ...people.map(person), year ?? '', plain(c['container-title'] ?? '')].join(' ')),
  };
}

// "Hale 2019": the first author's family name (else the paper or site it ran in, else the title) and the year.
export function shortName(s: Source | undefined) {
  const c = s?.csl as
    | { author?: Name[]; editor?: Name[]; 'container-title'?: string; issued?: { 'date-parts'?: number[][] } }
    | undefined;
  const p = c?.author?.[0] ?? c?.editor?.[0];
  const name = p?.family ?? p?.literal ?? c?.['container-title'] ?? (s ? heading(s) : strings.untitledSource);
  return [name, c?.issued?.['date-parts']?.[0]?.[0]].filter(Boolean).join(' ');
}

// "Hale 2019, p. 47": the short name and where in the source. Notes and Print.
export function noteCite(n: Note, s: Source | undefined) {
  const l = n.evidence?.locator;
  const at = l && (l.label === 'page' ? `p. ${l.value}` : `${l.label} ${l.value}`);
  const full = [shortName(s), at].filter(Boolean).join(', ');
  return n.speaker ? strings.quotedIn(unescapeText(n.speaker.name), full) : full;
}
