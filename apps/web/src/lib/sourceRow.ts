import type { Note, Source } from '@quotato/core/model/types';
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

type Name = { family?: string; given?: string; literal?: string };
const name = (p?: Name) => p && (p.literal ?? [p.family, p.given].filter(Boolean).join(', '));

// An interview has no title of its own; its person stands in.
export const heading = (s: Source) => {
  const c = s.csl as { title?: string; author?: Name[] };
  return c.title ?? c.author?.[0]?.family ?? c.author?.[0]?.literal ?? strings.untitledSource;
};

export function meta(s: Source): string {
  const c = s.csl as {
    author?: Name[];
    editor?: Name[];
    'container-title'?: string;
    issued?: { 'date-parts'?: number[][] };
  };
  const by = name(c.author?.[0]) || name(c.editor?.[0]) || c['container-title'];
  const year = c.issued?.['date-parts']?.[0]?.[0];
  return strings.sourceMeta(by, [kindOf(s).label, year, s.role && strings.roles[s.role]].filter(Boolean).join(', '));
}

export type Status = { text: string; icon?: IconName; tone?: 'warn' | 'busy' };

export function status(s: Source, notes: number, needsFix: boolean): Status {
  if (s.lookup === 'pending') return { text: strings.lookingItUp, icon: 'magnifying-glass', tone: 'busy' };
  if (s.lookup === 'failed') return { text: strings.notFound, icon: 'warning', tone: 'warn' };
  if (needsFix) return { text: strings.needsFix, icon: 'warning', tone: 'warn' };
  if (notes === 0 && Object.keys(s.blobs).length > 0) return { text: strings.notRead, icon: 'file-pdf' };
  return { text: strings.sourceNotes(notes) };
}

// "Hale 2019, p. 47": the first author's family name (else the paper or site it ran in, else the title), the year,
// and where in the source. Notes and Print.
export function noteCite(n: Note, s: Source | undefined) {
  const c = s?.csl as
    | { author?: Name[]; editor?: Name[]; 'container-title'?: string; issued?: { 'date-parts'?: number[][] } }
    | undefined;
  const p = c?.author?.[0] ?? c?.editor?.[0];
  const name = p?.family ?? p?.literal ?? c?.['container-title'] ?? (s ? heading(s) : strings.untitledSource);
  const by = [name, c?.issued?.['date-parts']?.[0]?.[0]].filter(Boolean).join(' ');
  const l = n.evidence?.locator;
  const at = l && (l.label === 'page' ? `p. ${l.value}` : `${l.label} ${l.value}`);
  const full = [by, at].filter(Boolean).join(', ');
  return n.speaker ? strings.quotedIn(unescapeText(n.speaker.name), full) : full;
}
