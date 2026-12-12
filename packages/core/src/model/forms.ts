import type * as Y from 'yjs';
import { detect, findIsbn } from '../sources/detect';
import { parseName } from '../sources/ingest';
import { escapeText, sanitize, unescapeText } from '../sources/sanitize';
import type { CslItem, ID, Note, Origin, Source } from './types';
import { createSource, readSource, setCsl, setSourceFields, USER } from './ydoc';

// R2 and plan V3: a guided form for every NHD kind. Field shapes follow decision 0003 (interview place in
// archive-place, kind in genre, lowercase) and the v1 goldens' inputs (golden-v1.test.ts): a database,
// platform, museum or archive in `archive`, a named collection in `archive_collection`, a box, folder or
// accession number in `archive_location`, a format in `medium`, an uploader in `container-author`.
export const FORM_KINDS = [
  'book',
  'article-journal',
  'article-magazine',
  'article-newspaper',
  'webpage',
  'interview',
  'personal_communication',
  'document',
  'graphic',
  'map',
  'motion_picture',
  'speech',
  'collection',
] as const;
export type FormKind = (typeof FORM_KINDS)[number];
// The form edits only these; saving another kind through it would turn it into a book and drop its fields.
export const isFormKind = (type: string): type is FormKind => (FORM_KINDS as readonly string[]).includes(type);

// The boxes each kind shows, in order, besides its people and date (design, Data model: Form collects).
export type Box =
  | 'title'
  | 'short'
  | 'genre'
  | 'recipient'
  | 'container'
  | 'volume'
  | 'issue'
  | 'pages'
  | 'publisher'
  | 'place'
  | 'medium'
  | 'duration'
  | 'directors'
  | 'archive'
  | 'uploader'
  | 'posted'
  | 'archivePlace'
  | 'collection'
  | 'location'
  | 'doi'
  | 'isbn'
  | 'url';
const ARTICLE: Box[] = ['title', 'short', 'container', 'pages', 'archive', 'location', 'url'];
export const BOXES: Record<FormKind, Box[]> = {
  book: ['title', 'short', 'volume', 'publisher', 'place', 'isbn', 'url'],
  'article-journal': ['title', 'short', 'container', 'volume', 'issue', 'pages', 'archive', 'doi', 'url'],
  'article-magazine': ARTICLE,
  'article-newspaper': ARTICLE,
  webpage: ['title', 'short', 'container', 'publisher', 'url'],
  interview: ['title', 'short', 'container', 'publisher', 'place', 'medium', 'duration', 'url'],
  personal_communication: ['genre', 'recipient', 'medium', 'collection', 'archive', 'archivePlace', 'location', 'url'],
  document: [
    'title',
    'short',
    'genre',
    'container',
    'publisher',
    'collection',
    'archive',
    'archivePlace',
    'location',
    'url',
  ],
  graphic: ['title', 'short', 'genre', 'medium', 'container', 'pages', 'archive', 'archivePlace', 'location', 'url'],
  map: ['title', 'short', 'medium', 'publisher', 'archive', 'archivePlace', 'url'],
  motion_picture: [
    'title',
    'short',
    'directors',
    'publisher',
    'medium',
    'duration',
    'archive',
    'uploader',
    'posted',
    'url',
  ],
  speech: ['title', 'short', 'medium', 'duration', 'archive', 'archivePlace', 'url'],
  collection: ['title', 'archive', 'archivePlace', 'location', 'url'],
};
export interface Person {
  given: string;
  family: string;
}
export interface FormFields {
  kind: FormKind;
  people: Person[]; // authors; for an interview, the person interviewed
  title: string;
  short: string; // the short title Chicago's notes use; empty cuts the title at its colon
  container: string;
  volume: string;
  issue: string;
  pages: string;
  publisher: string;
  place: string;
  year: string;
  month: string; // '1'..'12', or 's1'..'s4' for CSL seasons (spring, summer, autumn, winter)
  day: string;
  genre: string; // interview kind, e.g. "telephone interview" (empty = in person); else a description
  byMe: boolean; // the student did the interview: "interview by author"
  interviewer: string; // names, "and" between them, when the student didn't do the interview
  recipient: string;
  directors: string;
  medium: string;
  duration: string;
  archive: string;
  archivePlace: string;
  collection: string;
  location: string;
  uploader: string;
  postedYear: string;
  postedMonth: string;
  postedDay: string;
  partOf: string; // the id of the collection the item is in; empty when it isn't
  doi: string;
  isbn: string;
  url: string;
}

export const emptyForm = (kind: FormKind): FormFields => ({
  kind,
  people: [{ given: '', family: '' }],
  title: '',
  short: '',
  container: '',
  volume: '',
  issue: '',
  pages: '',
  publisher: '',
  place: '',
  year: '',
  month: '',
  day: '',
  genre: '',
  byMe: true,
  interviewer: '',
  recipient: '',
  directors: '',
  medium: '',
  duration: '',
  archive: '',
  archivePlace: '',
  collection: '',
  location: '',
  uploader: '',
  postedYear: '',
  postedMonth: '',
  postedDay: '',
  partOf: '',
  doi: '',
  isbn: '',
  url: '',
});

// Every variable a form owns. Saving sets each one (undefined deletes), so switching kind clears the
// other kind's fields; variables the form doesn't own (editor, translator from a lookup) are kept.
const OWNED = [
  'type',
  'author',
  'interviewer',
  'title',
  'title-short',
  'container-title',
  'volume',
  'issue',
  'page',
  'publisher',
  'publisher-place',
  'archive-place',
  'issued',
  'genre',
  'recipient',
  'director',
  'medium',
  'dimensions',
  'archive',
  'archive_collection',
  'archive_location',
  'container-author',
  'available-date',
  'DOI',
  'ISBN',
  'URL',
] as const;

// R4: typed text is escaped like every other ingest path; the form shows it unescaped.
const t = (s: string) => sanitize(s.trim()) || undefined;

// One name with no given name (Aristotle, an organization) is a literal.
const names = (people: Person[]) => {
  const out = people
    .filter((p) => p.family.trim() || p.given.trim())
    .map((p) => (p.given.trim() ? { family: t(p.family) ?? '', given: t(p.given) } : { literal: t(p.family) }));
  return out.length ? out : undefined;
};

// Decision 0003 stores genre and medium lowercase and the styles capitalize them. Only a capitalized first
// word is lowered, so names and acronyms in a description stay as typed ("FBI file for Langston Hughes").
const decap = (s: string) => s.trim().replace(/^\p{Lu}(?=\p{Ll})/u, (c) => c.toLowerCase());

// Typed names, "and" or ";" between them; each read as parseName reads one ("Fremont, Charles" too).
const typedNames = (text: string) => {
  const out = text
    .split(/\s+and\s+|;/)
    .map((n) => n.trim())
    .filter(Boolean)
    .map(parseName);
  return out.length ? out : undefined;
};

function date(year: string, month: string, day: string) {
  const y = Number(year);
  if (!year.trim() || !Number.isInteger(y)) return undefined;
  if (month.startsWith('s')) return { 'date-parts': [[y]], season: Number(month.slice(1)) };
  const parts = [y];
  if (month) {
    parts.push(Number(month));
    const d = Number(day); // as the year: text that isn't a whole number isn't a date part
    if (day.trim() && Number.isInteger(d)) parts.push(d);
  }
  return { 'date-parts': [parts] };
}

// Writes the boxes the kind shows; every other owned variable is undefined.
export function formToCsl(f: FormFields): Record<(typeof OWNED)[number], unknown> {
  const shown = new Set(BOXES[f.kind]);
  const box = (b: Box, v: string) => (shown.has(b) ? t(v) : undefined);
  const lower = (b: Box, v: string) => box(b, decap(v));
  const title = box('title', f.title);
  // CMOS short title: as typed, or the main title before the subtitle. Sanitized again, since the cut can
  // split a tag.
  const cut = title?.includes(': ') ? sanitize(title.slice(0, title.indexOf(': '))) : undefined;
  const doi = shown.has('doi') ? detect(f.doi) : null;
  const isbn = shown.has('isbn') ? findIsbn(f.isbn) : null;
  const uploader = box('uploader', f.uploader);
  const interview = f.kind === 'interview';
  const csl: Record<(typeof OWNED)[number], unknown> = Object.fromEntries(OWNED.map((k) => [k, undefined])) as never;
  Object.assign(csl, {
    type: f.kind,
    author: names(f.people),
    issued: date(f.year, f.month, f.day),
    title,
    'title-short': title && (box('short', f.short) ?? cut),
    genre: interview ? t(decap(f.genre)) : f.kind === 'speech' ? 'speech' : lower('genre', f.genre),
    interviewer: interview ? (f.byMe ? [{ literal: 'author' }] : typedNames(f.interviewer)) : undefined,
    recipient: shown.has('recipient') ? typedNames(f.recipient) : undefined,
    director: shown.has('directors') ? typedNames(f.directors) : undefined,
    'container-title': box('container', f.container),
    volume: box('volume', f.volume),
    issue: box('issue', f.issue),
    page: box('pages', f.pages),
    publisher: box('publisher', f.publisher),
    'publisher-place': f.kind === 'book' ? t(f.place) : undefined,
    'archive-place': interview ? t(f.place) : box('archivePlace', f.archivePlace),
    medium: lower('medium', f.medium),
    dimensions: box('duration', f.duration),
    archive: box('archive', f.archive),
    archive_collection: box('collection', f.collection),
    archive_location: box('location', f.location),
    'container-author': uploader && [{ literal: uploader }],
    'available-date': shown.has('posted') ? date(f.postedYear, f.postedMonth, f.postedDay) : undefined,
    DOI: doi?.kind === 'doi' ? escapeText(doi.value) : undefined, // an identifier is text, never markup
    ISBN: isbn ?? undefined,
    URL: box('url', f.url),
  });
  return csl;
}

const str = (v: unknown) => (typeof v === 'string' ? unescapeText(v) : typeof v === 'number' ? String(v) : '');
type Name = { family?: string; given?: string; literal?: string; 'non-dropping-particle'?: string };
const nameText = (v: unknown) =>
  ((v as Name[] | undefined) ?? [])
    .map((n) => n.literal ?? [n.given, n['non-dropping-particle'], n.family].filter(Boolean).map(str).join(' '))
    .join(' and ');
const dateParts = (v: unknown) => {
  const d = v as { 'date-parts'?: number[][]; season?: number } | undefined;
  const [y, m, day] = d?.['date-parts']?.[0] ?? [];
  return { year: str(y), month: d?.season ? `s${d.season}` : str(m), day: str(day) };
};

// Prefill (R1): a failed lookup opens the form with its identifier and whatever fields it has.
export function sourceToForm(s: Pick<Source, 'csl' | 'ids' | 'collectionId'>): FormFields {
  const c = s.csl as CslItem & Record<string, unknown>;
  const kind: FormKind = isFormKind(c.type) ? c.type : 'book';
  const f = emptyForm(kind);
  const people = (c.author as { family?: string; given?: string; literal?: string }[] | undefined) ?? [];
  if (people.length) f.people = people.map((p) => ({ given: str(p.given), family: str(p.family ?? p.literal) }));
  const posted = dateParts(c['available-date']);
  const interviewer = c.interviewer as Name[] | undefined;
  Object.assign(f, {
    ...dateParts(c.issued),
    title: str(c.title),
    short: str(c['title-short']),
    container: str(c['container-title']),
    volume: str(c.volume),
    issue: str(c.issue),
    pages: str(c.page),
    publisher: str(c.publisher),
    place: str(kind === 'interview' ? c['archive-place'] : c['publisher-place']),
    genre: str(c.genre),
    byMe: kind !== 'interview' || interviewer?.[0]?.literal === 'author',
    interviewer: interviewer?.[0]?.literal === 'author' ? '' : nameText(interviewer),
    recipient: nameText(c.recipient),
    directors: nameText(c.director),
    medium: str(c.medium),
    duration: str(c.dimensions),
    archive: str(c.archive),
    archivePlace: kind === 'interview' ? '' : str(c['archive-place']),
    collection: str(c.archive_collection),
    location: str(c.archive_location),
    uploader: nameText(c['container-author']),
    postedYear: posted.year,
    postedMonth: posted.month,
    postedDay: posted.day,
    partOf: s.collectionId ?? '',
    doi: s.ids.doi ?? str(c.DOI),
    isbn: s.ids.isbn?.[0] ?? str(c.ISBN),
    url: str(c.URL),
  });
  return f;
}

// Creates the source, or saves an edit. A draft whose kind is what the source still is writes, as typed, only
// the fields that changed since it opened: the form can't show every field exactly (a name particle, a date
// range, a book's DOI), so rewriting the rest would lose them. A failed lookup, a change of kind, or a draft
// opened before another tab changed the kind writes the whole draft and its identifiers. A typed source has
// no lookup state, so a failed one stops offering the form.
// Fields that mean the same whatever the kind, kept when it changes.
const KINDLESS = new Set(['id', 'accessed', 'language', 'abstract', 'note']);

export function saveForm(doc: Y.Doc, f: FormFields, sourceId?: ID, opened?: FormFields): ID {
  const csl = formToCsl(f);
  // The DOI as detected, not as escaped for CSL, so a paste of the same DOI still finds this source.
  const doi = csl.DOI ? detect(f.doi)?.value : undefined;
  const isbn = csl.ISBN as string | undefined;
  const ids: Source['ids'] = { ...(doi && { doi }), ...(isbn && { isbn: [isbn] }) };
  let id = sourceId ?? '';
  doc.transact(() => {
    if (!sourceId) {
      const fields = Object.fromEntries(Object.entries(csl).filter(([, v]) => v !== undefined));
      const provenance = Object.fromEntries(Object.keys(fields).map((k) => [k, 'typed' as Origin]));
      id = createSource(doc, { csl: fields as Omit<CslItem, 'id'>, provenance, ids });
      return;
    }
    const was = readSource(doc, sourceId);
    if (!was) return;
    const failed = was.lookup === 'failed';
    if (!failed && !isFormKind(was.csl.type)) throw new Error(`the form can't edit a ${was.csl.type}`);
    if (!opened || failed || f.kind !== opened.kind || was.csl.type !== opened.kind) {
      // A failed DOI filled in as a kind with no DOI box keeps the DOI it was pasted with.
      if (failed && was.ids.doi && csl.DOI === undefined && f.doi === opened?.doi) {
        csl.DOI = escapeText(was.ids.doi);
        ids.doi = was.ids.doi;
      }
      for (const [k, v] of Object.entries(csl)) setCsl(doc, sourceId, k, v, 'typed');
      // A new kind drops what only the old one printed (a book's editor or series in a video's citation).
      if (f.kind !== was.csl.type) {
        for (const k of Object.keys(was.csl)) {
          if (!(OWNED as readonly string[]).includes(k) && !KINDLESS.has(k))
            setCsl(doc, sourceId, k, undefined, 'typed');
        }
      }
      // A pasted URL stays its dedup key whatever the form's URL box says.
      setSourceFields(doc, sourceId, { ids: { ...ids, ...(was.ids.url && { url: was.ids.url }) }, lookup: undefined });
      return;
    }
    const before = formToCsl(opened);
    const changed = OWNED.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(csl[k]));
    // A short title left as it opened follows a fixed title, even when both drafts cut none (a lookup may
    // have cut one).
    if (changed.includes('title') && f.short === opened.short) {
      csl['title-short'] = formToCsl({ ...f, short: '' })['title-short'];
      if (!changed.includes('title-short')) changed.push('title-short');
    }
    for (const k of changed) setCsl(doc, sourceId, k, k === 'author' ? authors(f, opened, was) : csl[k], 'typed');
    // An identifier and its dedup key move together, and only through a box the kind shows.
    if (changed.includes('DOI') || changed.includes('ISBN')) {
      const next = {
        ...was.ids,
        ...(changed.includes('DOI') && { doi: ids.doi }),
        ...(changed.includes('ISBN') && { isbn: ids.isbn }),
      };
      setSourceFields(doc, sourceId, { ids: Object.fromEntries(Object.entries(next).filter(([, v]) => v)) });
    }
  }, USER);
  // A collection isn't itself in one.
  const partOf = f.kind === 'collection' ? '' : f.partOf;
  if ((readSource(doc, id)?.collectionId ?? '') !== partOf)
    setSourceFields(doc, id, { collectionId: partOf || undefined });
  return id;
}

// An author row left as it opened keeps its stored name, which can hold more than the form shows (a "van").
function authors(f: FormFields, opened: FormFields, was: Source) {
  const stored = was.csl.author as unknown[] | undefined;
  const out = f.people.flatMap((p, i) => {
    const typed = names([p]) ?? [];
    const same = JSON.stringify(p) === JSON.stringify(opened.people[i]);
    return same && typed.length && stored?.[i] ? [stored[i]] : typed;
  });
  return out.length ? out : undefined;
}

// V6 Indirect quotes: who said a quote the source quotes, and the stub of where they said it. Stored as the form
// stores a typed field, since it goes to citeproc.
export type SpeakerForm = { first: string; last: string; title: string; year: string };

export function speakerFromForm(f: SpeakerForm): Note['speaker'] {
  const [given, family, title, year] = [f.first, f.last, f.title, f.year].map((v) => sanitize(v.trim()));
  if (!family) return undefined;
  return {
    name: given ? `${given} ${family}` : family,
    original: {
      author: [{ family, ...(given && { given }) }],
      ...(title && { title }),
      ...(year && { issued: { 'date-parts': [[Number(year)]] } }),
    },
  };
}

export function speakerForm(s: Note['speaker']): SpeakerForm {
  const author = s?.original?.author[0] as { family?: string; given?: string; literal?: string } | undefined;
  const year = (s?.original?.issued as { 'date-parts'?: number[][] } | undefined)?.['date-parts']?.[0]?.[0];
  return {
    first: str(author?.given),
    last: str(author?.family ?? author?.literal ?? s?.name),
    title: str(s?.original?.title),
    year: year === undefined ? '' : String(year),
  };
}
