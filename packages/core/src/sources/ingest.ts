import { withoutPlatforms } from '../checks/rules';
import { err, ok, type Result } from '../errors';
import type { CslItem, Origin } from '../model/types';
import { atOnePrecision, type CslDate, type Name, parseDate, parseName, SEASONS } from './parse';
import { sanitize } from './sanitize';

// The N1–N6 rules are packages/fixtures/golden/derived.json's `normalizeRules`.
export type Ingested = { csl: Omit<CslItem, 'id'>; provenance: Record<string, Origin> };

type Obj = Record<string, unknown>;

const NAME_VARS = new Set([
  'author',
  'editor',
  'translator',
  'container-author',
  'collection-editor',
  'composer',
  'director',
  'illustrator',
  'interviewer',
  'recipient',
  'reviewed-author',
  'original-author',
  'editorial-director',
]);
const DATE_VARS = new Set(['issued', 'accessed', 'available-date', 'event-date', 'original-date', 'submitted']);

// N1, plus the other Crossref types that aren't CSL.
const CROSSREF_TYPES: Record<string, string> = {
  'journal-article': 'article-journal',
  'book-chapter': 'chapter',
  'book-section': 'chapter',
  'book-part': 'chapter',
  monograph: 'book',
  'edited-book': 'book',
  'reference-book': 'book',
  'book-set': 'book',
  'book-series': 'book',
  'proceedings-article': 'paper-conference',
  'posted-content': 'article',
  'reference-entry': 'entry',
  dissertation: 'thesis',
};

// What a looked-up record contributes. Crossref's other fields are its own (subtitle, ISSN, abstract, ...)
// or would be cited wrongly (its URL is the DOI again; an ISBN list covers every binding).
const LOOKUP_FIELDS = [
  'type',
  'author',
  'editor',
  'translator',
  'container-author',
  'collection-editor',
  'title',
  'container-title',
  'collection-title',
  'volume',
  'issue',
  'page',
  'number',
  'publisher',
  'publisher-place',
  'issued',
  'DOI',
];

export function ingest(raw: unknown, origin: Origin): Result<Ingested> {
  if (!isObj(raw)) return err('R003', 'record is not an object');
  const csl =
    origin === 'openlibrary'
      ? openLibrary(raw)
      : origin === 'crossref' || origin === 'datacite'
        ? cslRecord(raw)
        : clean(raw);
  if (!csl.ok) return csl;
  const value = withoutPlatforms(csl.value);
  const provenance: Record<string, Origin> = {};
  for (const key of Object.keys(value)) provenance[key] = origin;
  return ok({ csl: value, provenance });
}

function cslRecord(raw: Obj): Result<Omit<CslItem, 'id'>> {
  const picked: Obj = {};
  for (const key of LOOKUP_FIELDS) if (key in raw) picked[key] = raw[key];
  const subtitle = first(raw.subtitle);
  const title = first(raw.title);
  if (title && subtitle) picked.title = `${title}: ${subtitle}`; // N3
  if (typeof picked.type === 'string') picked.type = CROSSREF_TYPES[picked.type] ?? picked.type; // N1
  const csl = clean(picked);
  if (!csl.ok) return csl;
  // A journal's publisher is often its platform (Project MUSE), and no style cites it for an article.
  if (csl.value.type === 'article-journal') {
    delete csl.value.publisher;
    delete csl.value['publisher-place'];
  }
  return ok(lookupRules(csl.value));
}

type Edition = {
  title?: unknown;
  subtitle?: unknown;
  authors?: unknown;
  contributors?: unknown;
  publishers?: unknown;
  publish_places?: unknown;
  publish_date?: unknown;
};

// N5
function openLibrary(raw: Obj): Result<Omit<CslItem, 'id'>> {
  const e = raw.edition as Edition | undefined;
  const records = (isObj(raw.authors) ? raw.authors : {}) as Record<string, { name?: unknown } | undefined>;
  if (!isObj(e)) return err('R003', 'no Open Library edition');
  const names = (list: unknown[]) => list.filter((n): n is string => typeof n === 'string').map(parseName);
  const year = typeof e.publish_date === 'string' ? e.publish_date.match(/\d{4}/)?.[0] : undefined;
  const title = first(e.title);
  const subtitle = first(e.subtitle);
  const csl = clean({
    type: 'book',
    author: names(
      list(e.authors).map((a) =>
        typeof a?.key === 'string' && Object.hasOwn(records, a.key) ? records[a.key]?.name : undefined,
      ),
    ),
    translator: names(
      list(e.contributors)
        .filter((c) => c?.role === 'Translator')
        .map((c) => c?.name),
    ),
    title: title && subtitle ? `${title}: ${subtitle}` : title,
    publisher: first(e.publishers),
    'publisher-place': first(e.publish_places),
    issued: year ? { 'date-parts': [[Number(year)]] } : undefined,
    // The identifier looked up, not the record's first ISBN: an edition lists every binding.
    ISBN: raw.isbn,
  });
  return csl.ok ? ok(lookupRules(csl.value)) : csl;
}

function lookupRules(csl: Omit<CslItem, 'id'>): Omit<CslItem, 'id'> {
  const title = typeof csl.title === 'string' ? csl.title : '';
  const colon = title.search(/:(?![^<]*>)/); // not the one in <span style="font-variant:small-caps;">
  if (colon > 0) csl['title-short'] = sanitize(title.slice(0, colon).trim()); // N4; the cut can split a tag
  // N6: books and chapters cite the year; everything else up to the month.
  const issued = csl.issued as CslDate | undefined;
  if (issued?.['date-parts']) {
    // A range's two ends at one precision too: citeproc refuses [[2020], [2021, 3]].
    const keep = Math.min(
      csl.type === 'book' || csl.type === 'chapter' ? 1 : 2,
      ...issued['date-parts'].map((p) => p.length),
    );
    issued['date-parts'] = issued['date-parts'].map((p) => p.slice(0, keep));
  }
  return csl;
}

// Every CSL-shaped record goes through here: names, dates, and every string through sanitize().
function clean(raw: Obj): Result<Omit<CslItem, 'id'>> {
  const out: Obj = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'id' || value === undefined || value === null) continue;
    let v: unknown;
    if (NAME_VARS.has(key)) v = cleanNames(value);
    else if (DATE_VARS.has(key)) v = cleanDate(value);
    else if (typeof value === 'number' && Number.isFinite(value))
      v = String(value); // citeproc reads strings only
    else v = first(value);
    if (v === undefined) continue;
    // Decision 0003: genre and medium are stored lowercase; the styles capitalize where they need to.
    out[key] = (key === 'genre' || key === 'medium') && typeof v === 'string' ? v.toLowerCase() : v;
  }
  if (typeof out.type !== 'string') return err('R003', 'record has no type');
  return ok(out as Omit<CslItem, 'id'>);
}

// A string, or the first string of an array (Crossref sends container-title and subtitle as arrays).
function first(value: unknown): string | undefined {
  const s = Array.isArray(value) ? value[0] : value;
  if (typeof s !== 'string') return undefined;
  const clean = sanitize(s.trim());
  return clean === '' ? undefined : clean;
}

function cleanNames(value: unknown): Name[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const names = value.map(cleanName).filter((n): n is Name => n !== undefined);
  return names.length ? names : undefined;
}

function cleanName(value: unknown): Name | undefined {
  if (typeof value === 'string') return parseName(value);
  if (!isObj(value)) return undefined;
  // N2: Crossref sends organizations as `name`, often with a catalog's trailing period.
  const literal = first(value.literal) ?? first(value.name)?.replace(/\.$/, '');
  if (literal && !value.family) return { literal };
  const name: Name = {};
  for (const key of ['family', 'given', 'suffix', 'non-dropping-particle', 'dropping-particle'] as const) {
    const v = first(value[key]);
    if (v) (name as Record<string, string>)[key] = v;
  }
  return name.family || name.given ? name : undefined;
}

function cleanDate(value: unknown): CslDate | undefined {
  if (typeof value === 'string') return parseDate(value);
  if (!isObj(value)) return undefined;
  const parts = Array.isArray(value['date-parts']) ? value['date-parts'] : [];
  const dateParts = parts
    .slice(0, 2)
    .map((p) =>
      (Array.isArray(p) ? p : [])
        .filter((n) => (typeof n === 'number' || typeof n === 'string') && n !== '')
        .map(Number)
        .filter(Number.isInteger)
        .slice(0, 3),
    )
    .filter((p) => p.length > 0);
  if (dateParts.length) {
    const date: CslDate = { 'date-parts': atOnePrecision(dateParts) };
    const word = first(value.season);
    const season =
      typeof value.season === 'number' && Number.isInteger(value.season)
        ? value.season
        : (SEASONS.get(word?.toLowerCase() ?? '') ?? word);
    if (season) date.season = season;
    if (value.circa) date.circa = true;
    return date;
  }
  const text = first(value.raw) ?? first(value.literal);
  return text ? parseDate(text) : undefined;
}

const list = (v: unknown): ({ key?: unknown; role?: unknown; name?: unknown } | undefined)[] =>
  Array.isArray(v) ? v : [];
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
