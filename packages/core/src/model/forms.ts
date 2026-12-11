import type * as Y from 'yjs';
import { detect } from '../sources/detect';
import { escapeText, sanitize, unescapeText } from '../sources/sanitize';
import type { CslItem, ID, Origin, Source } from './types';
import { createSource, readSource, setCsl, setSourceFields, USER } from './ydoc';

// R2: manual forms for a book, a journal article and an interview. Field shapes follow decision 0003
// (interview place in archive-place, kind in genre, lowercase).
export type FormKind = 'book' | 'article-journal' | 'interview';
// The form edits only these; saving another kind through it would turn it into a book and drop its fields.
export const isFormKind = (type: string): type is FormKind =>
  type === 'book' || type === 'article-journal' || type === 'interview';
export interface Person {
  given: string;
  family: string;
}
export interface FormFields {
  kind: FormKind;
  people: Person[]; // authors; for an interview, the person interviewed
  title: string;
  container: string;
  volume: string;
  issue: string;
  pages: string;
  publisher: string;
  place: string;
  year: string;
  month: string; // '1'..'12', or 's1'..'s4' for CSL seasons (spring, summer, autumn, winter)
  day: string;
  genre: string; // interview kind, e.g. "telephone interview"; empty = in person
  byMe: boolean; // the student did the interview: "interview by author"
  doi: string;
  isbn: string;
  url: string;
}

export const emptyForm = (kind: FormKind): FormFields => ({
  kind,
  people: [{ given: '', family: '' }],
  title: '',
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

function issued(f: FormFields) {
  const y = Number(f.year);
  if (!f.year.trim() || !Number.isInteger(y)) return undefined;
  if (f.month.startsWith('s')) return { 'date-parts': [[y]], season: Number(f.month.slice(1)) };
  const parts = [y];
  if (f.month) {
    parts.push(Number(f.month));
    const d = Number(f.day); // as the year: text that isn't a whole number isn't a date part
    if (f.day.trim() && Number.isInteger(d)) parts.push(d);
  }
  return { 'date-parts': [parts] };
}

export function formToCsl(f: FormFields): Record<(typeof OWNED)[number], unknown> {
  const title = t(f.title);
  const doi = detect(f.doi);
  const isbn = detect(f.isbn);
  const csl: Record<(typeof OWNED)[number], unknown> = Object.fromEntries(OWNED.map((k) => [k, undefined])) as never;
  Object.assign(csl, { type: f.kind, author: names(f.people), issued: issued(f) });
  if (f.kind === 'interview') {
    Object.assign(csl, {
      interviewer: f.byMe ? [{ literal: 'author' }] : undefined,
      genre: t(f.genre.toLowerCase()),
      'archive-place': t(f.place),
    });
    return csl;
  }
  // CMOS short title: the main title, before the subtitle. Sanitized again, since the cut can split a tag.
  const short = title?.includes(': ') ? sanitize(title.slice(0, title.indexOf(': '))) : undefined;
  Object.assign(csl, { title, 'title-short': short, volume: t(f.volume), URL: t(f.url) });
  if (f.kind === 'book') {
    Object.assign(csl, {
      publisher: t(f.publisher),
      'publisher-place': t(f.place),
      ISBN: isbn?.kind === 'isbn' ? isbn.value : undefined,
    });
  } else {
    Object.assign(csl, {
      'container-title': t(f.container),
      issue: t(f.issue),
      page: t(f.pages),
      DOI: doi?.kind === 'doi' ? escapeText(doi.value) : undefined, // an identifier is text, never markup
    });
  }
  return csl;
}

const str = (v: unknown) => (typeof v === 'string' ? unescapeText(v) : typeof v === 'number' ? String(v) : '');

// Prefill (R1): a failed lookup opens the form with its identifier and whatever fields it has.
export function sourceToForm(s: Pick<Source, 'csl' | 'ids'>): FormFields {
  const c = s.csl as CslItem & Record<string, unknown>;
  const kind: FormKind = c.type === 'interview' || c.type === 'article-journal' ? c.type : 'book';
  const f = emptyForm(kind);
  const people = (c.author as { family?: string; given?: string; literal?: string }[] | undefined) ?? [];
  if (people.length) f.people = people.map((p) => ({ given: str(p.given), family: str(p.family ?? p.literal) }));
  const d = c.issued as { 'date-parts'?: number[][]; season?: number } | undefined;
  const [y, m, day] = d?.['date-parts']?.[0] ?? [];
  Object.assign(f, {
    title: str(c.title),
    container: str(c['container-title']),
    volume: str(c.volume),
    issue: str(c.issue),
    pages: str(c.page),
    publisher: str(c.publisher),
    place: str(kind === 'interview' ? c['archive-place'] : c['publisher-place']),
    year: str(y),
    month: d?.season ? `s${d.season}` : str(m),
    day: str(day),
    genre: str(c.genre),
    byMe: kind !== 'interview' || Array.isArray(c.interviewer),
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
      // A pasted URL stays its dedup key whatever the form's URL box says.
      setSourceFields(doc, sourceId, { ids: { ...ids, ...(was.ids.url && { url: was.ids.url }) }, lookup: undefined });
      return;
    }
    const before = formToCsl(opened);
    const changed = OWNED.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(csl[k]));
    // The short title comes from the title, even when both drafts cut none (a lookup may have cut one).
    if (changed.includes('title') && !changed.includes('title-short')) changed.push('title-short');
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
