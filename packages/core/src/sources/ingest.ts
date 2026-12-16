import { withoutPlatforms } from '../checks/rules';
import { err, ok, type Result } from '../errors';
import type { CslItem, Origin } from '../model/types';
import { sanitize } from './sanitize';

// The N1–N6 rules are packages/fixtures/golden/derived.json's `normalizeRules`.
export type Ingested = { csl: Omit<CslItem, 'id'>; provenance: Record<string, Origin> };

type Obj = Record<string, unknown>;
type Name = { family?: string; given?: string; literal?: string; suffix?: string; 'non-dropping-particle'?: string };
type CslDate = { 'date-parts'?: number[][]; season?: number | string; circa?: true; literal?: string };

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

const PARTICLES = new Set([
  'da',
  'de',
  'del',
  'della',
  'der',
  'des',
  'di',
  'do',
  'dos',
  'du',
  'la',
  'le',
  'van',
  'von',
  'den',
  'ter',
  'ten',
]);
const SUFFIX = /^(?:jr|sr|ii|iii|iv)\.?$/i;

// One string to a CSL name. A single word is a single-name author (Aristotle). Particles join the family
// name: lowercase ones as CSL's non-dropping particle (van Gogh), capitalized ones as written (Du Bois).
export function parseName(input: string): Name {
  const name = splitName(sanitize(input.replace(/\s+/g, ' ').trim()));
  // Splitting sanitized text can cut a tag from its partner ("<i>Ann Lee</i>"), and a stored string must be whole.
  return Object.fromEntries((Object.entries(name) as [string, string][]).map(([k, v]) => [k, sanitize(v)])) as Name;
}

function splitName(s: string): Name {
  if (s.includes(',')) {
    const [family = '', given = '', suffix = ''] = s.split(',').map((p) => p.trim());
    return { family, ...(given && { given }), ...(SUFFIX.test(suffix) && { suffix }) };
  }
  const words = s.split(' ');
  if (words.length === 1) return { literal: s };
  const suffix = words.length > 2 && SUFFIX.test(words.at(-1) ?? '') ? words.pop() : undefined;
  let start = words.length - 1;
  while (start > 1 && PARTICLES.has((words[start - 1] ?? '').toLowerCase())) start--;
  const name: Name = { given: words.slice(0, start).join(' ') };
  const family = words.slice(start);
  const lower: string[] = [];
  while (family.length > 1 && family[0] === family[0]?.toLowerCase()) lower.push(family.shift() as string);
  if (lower.length) name['non-dropping-particle'] = lower.join(' ');
  name.family = family.join(' ');
  if (suffix) name.suffix = suffix;
  return name;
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

// citeproc throws on a range whose ends differ in precision ([[2020], [2021, 3]]): both keep what the shorter has.
function atOnePrecision(parts: number[][]): number[][] {
  const keep = Math.min(...parts.map((p) => p.length));
  return parts.map((p) => p.slice(0, keep));
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// No prototype: a word from a file ("constructor") is not a key.
const SEASONS = new Map([
  ['spring', 1],
  ['summer', 2],
  ['fall', 3],
  ['autumn', 3],
  ['winter', 4],
]);

// Free-text dates: "1991", "1991-02-12", "February 12, 1991", "12 Feb. 1991", "Winter 2011", "c. 1856",
// "[1856?]", "1947–1965", "1947–65". "n.d." is no date at all (the style prints it, MLA leaves it out);
// anything else stays a literal.
export function parseDate(input: string): CslDate | undefined {
  let s = input.trim();
  if (/^\[?(?:n\.\s?d\.?|no date|undated)\]?$/i.test(s)) return undefined;
  let circa = false;
  s = s.replace(/^\[?\s*(?:c\.|ca\.|circa)\s*/i, () => {
    circa = true;
    return '';
  });
  s = s.replace(/^\[(.*)\]$/, '$1');
  if (s.endsWith('?')) {
    circa = true;
    s = s.slice(0, -1);
  }
  const one = single(s);
  let dateParts = one && [one.parts];
  if (!one) {
    const [a, b, ...rest] = s.split(/\s*[–—/]\s*|\s+to\s+|(?<=\d)-(?=\d)/);
    const from = a && !rest.length ? single(a) : undefined;
    // "1947–65": the end year borrows the start's century.
    const end = b && /^\d{2}$/.test(b) && from ? `${String(from.parts[0]).slice(0, 2)}${b}` : b;
    const to = end ? single(end) : undefined;
    if (from && to && (to.parts[0] ?? 0) >= (from.parts[0] ?? 0)) dateParts = atOnePrecision([from.parts, to.parts]);
  }
  if (!dateParts) return { literal: sanitize(input.trim()) };
  return {
    'date-parts': dateParts,
    ...(one?.season && { season: one.season }),
    ...(circa && { circa: true as const }),
  };
}

function single(s: string): { parts: number[]; season?: number } | undefined {
  const t = s.trim().toLowerCase().replace(/,/g, '');
  let m = t.match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/);
  if (m) {
    const parts = [m[1], m[2], m[3]].filter(Boolean).map(Number);
    return (parts[1] ?? 1) <= 12 ? { parts } : undefined;
  }
  m = t.match(/^(spring|summer|fall|autumn|winter) (\d{4})$/);
  if (m) return { parts: [Number(m[2])], season: SEASONS.get(m[1] as string) as number };
  const month = (w: string | undefined) => (w ? MONTHS.indexOf(w.replace(/\.$/, '').slice(0, 3)) + 1 : 0);
  m = t.match(/^([a-z]+\.?) (?:(\d{1,2}) )?(\d{4})$/) ?? t.match(/^(\d{1,2}) ([a-z]+\.?) (\d{4})$/);
  if (!m) return undefined;
  const [mon, day] = /^\d/.test(m[1] as string) ? [m[2], m[1]] : [m[1], m[2]];
  const mo = month(mon);
  if (!mo) return undefined;
  return { parts: day ? [Number(m[3]), mo, Number(day)] : [Number(m[3]), mo] };
}

const list = (v: unknown): ({ key?: unknown; role?: unknown; name?: unknown } | undefined)[] =>
  Array.isArray(v) ? v : [];
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
