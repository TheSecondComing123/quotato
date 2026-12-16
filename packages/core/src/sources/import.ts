import { plugins } from '@citation-js/core';
import '@citation-js/plugin-ris';
import '@citation-js/plugin-bibtex';
import { err, ok, type Result } from '../errors';
import type { Origin } from '../model/types';
import { type Ingested, ingest } from './ingest';

const as = (forceType: string) => ({ forceType, generateGraph: false }) as Parameters<typeof plugins.input.chain>[1];

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
// No prototype: a word from a file ("constructor") is not a key.
const SEASONS: Record<string, number> = Object.assign(Object.create(null), {
  spring: 1,
  summer: 2,
  fall: 3,
  autumn: 3,
  winter: 4,
});

// Crossref's BibTeX writes month=June, July or Sept unbraced; BibTeX's own macros name only jan to dec.
const bibStrings = plugins.config.get('@bibtex').constants.defaultStrings as Record<string, string>;
for (const [i, m] of MONTHS.entries()) bibStrings[m] = String(i + 1).padStart(2, '0');
bibStrings.sept = '09';

// Plan V3: a CSL-JSON file (Zotero, ZoteroBib, Quotato's own export.csl.json), one item or a list.
// Every item is read or the file is refused, naming the first that isn't.
export function readCslJson(text: string): Result<Ingested[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return err('R003', 'not JSON');
  }
  return readItems(Array.isArray(raw) ? raw : [raw], 'csljson');
}

const LONG_NAME = /(?<![^\s,{}=])(?:(?!and\b)[^\s,{}=]+\s+){1000}/i;

// An import file by what it holds: CSL-JSON, RIS (JSTOR, EBSCO, Zotero, ...) or BibTeX.
export function readImport(file: string): Result<Ingested[]> {
  // file.text() drops one byte order mark; a doubled one, or another reader's, would end up in the first record.
  const text = file.replace(/^\uFEFF+/, '');
  if (/^\s*[[{]/.test(text)) return readCslJson(text);
  try {
    if (/^[ \t]*TY {2}- /m.test(text)) return readItems(ris(text), 'ris');
    // Blanks but not line ends: with m, \s* here would rescan the rest of a long run of blank lines from each one.
    if (/^[^\S\n\r\u2028\u2029]*@\w+\s*[{(]/m.test(text)) {
      // The plugin reads a name of many words (no comma, no "and") in quadratic time: 25000 words took 2 s.
      if (LONG_NAME.test(text)) return err('R003', 'a BibTeX name has too many words to read');
      return readItems(plugins.input.chain(text, as('@biblatex/text')), 'bibtex');
    }
  } catch (e) {
    return err('R003', e instanceof Error ? e.message : 'unreadable');
  }
  return err('R003', 'not CSL-JSON, RIS or BibTeX');
}

function readItems(items: unknown[], origin: Origin): Result<Ingested[]> {
  const out: Ingested[] = [];
  for (const [i, item] of items.entries()) {
    const r = ingest(origin === 'csljson' ? item : fromFile(item), origin);
    if (!r.ok) return err('R003', `item ${i + 1}: ${r.error.detail}`);
    out.push(r.value);
  }
  return out.length ? ok(out) : err('R003', 'no items');
}

// What an RIS or BibTeX record says differently from CSL-JSON. A BibTeX key is the exporter's label for the
// entry. Several ISSNs are one CSL string, "a, b"; of several ISBNs (one per binding) the first is kept, as
// Zotero's CSL-JSON does. A journal's PB is its publisher or platform (Crossref writes Project MUSE), which no
// style cites for an article; the database an article was found in is DB.
function fromFile(item: unknown) {
  if (typeof item !== 'object' || item === null) return item;
  const { 'citation-key': _, ...rest } = item as Record<string, unknown>;
  const ids = (v: unknown): string[] =>
    Array.isArray(v) ? v.flatMap(ids) : typeof v === 'string' ? v.split(/[\s,]+/).filter(Boolean) : [];
  if (rest.ISSN) rest.ISSN = ids(rest.ISSN).join(', ');
  if (rest.ISBN) rest.ISBN = ids(rest.ISBN)[0];
  // A start page alone is all some RIS records give: the plugin's old spec (picked by tags like ID, A1 or T1) reads
  // SP as page-first and makes a page only of SP with EP. CSL's page-first is derived from page, so it isn't kept.
  if (rest['page-first']) rest.page ??= rest['page-first'];
  delete rest['page-first'];
  // RIS files a newspaper article's AU as "reporter", which CSL has no name variable for.
  if (rest.reporter) rest.author ??= [rest.reporter].flat();
  delete rest.reporter;
  if (rest.type === 'article-journal') {
    delete rest.publisher;
    delete rest['publisher-place'];
  }
  return rest;
}

// One record at a time, so each keeps its own dates. The plugin takes a chapter's date from PY, the year
// alone, over Zotero's full DA. JSTOR puts the season or months of an issue only in its C1 note ("Full
// publication date: Fall, 1992", "Jul. - Aug., 1997").
// A record runs from its TY line to its ER, or to the next TY when its ER is missing; a tag indented by an
// exporter counts as written at the line's start. Text after an ER is the exporter's own (a footer), but a
// tag there belongs to no record and refuses the file. Each record must read as exactly one source.
function ris(text: string): unknown[] {
  return text
    .replace(/\r\n?/g, '\n') // the plugin ends a line only at \n or \r\n; a lone \r is how old Mac exporters end one
    .replace(/^[ \t]+(?=[A-Z][A-Z0-9] {2}-)/gm, '')
    .split(/^(?=TY {2}- )/m)
    .filter((r) => r.startsWith('TY  - '))
    .map((r, i) => {
      const end = /^ER {2}-.*$/m.exec(r);
      const body = end ? r.slice(0, end.index) : r;
      if (end && /^[A-Z][A-Z0-9] {2}-/m.test(r.slice(end.index + end[0].length)))
        throw new Error(`a field after record ${i + 1}'s end`);
      const rec = fields(body);
      if (Object.keys(rec).length < 2) throw new Error(`record ${i + 1} has no fields`);
      const items = plugins.input.chain(rec, { generateGraph: false } as Parameters<typeof plugins.input.chain>[1]);
      if (items.length !== 1) throw new Error(`record ${i + 1} isn't one source`);
      const item: Record<string, unknown> = { ...items[0] };
      for (const [k, v] of Object.entries(item)) {
        const parts = (v as { 'date-parts'?: unknown[][] } | null)?.['date-parts'];
        if (!parts) continue;
        const kept = parts.map(datePart).filter((d) => d.length);
        if (kept.length) item[k] = { ...(v as object), 'date-parts': kept };
        else delete item[k];
      }
      // The plugin takes a chapter's date from PY over a fuller DA ("2020/01/15/").
      const year = (item.issued as { 'date-parts'?: number[][] } | undefined)?.['date-parts']?.[0];
      const da = datePart(/^DA {2}- (.*)$/m.exec(body)?.[1]?.split('/') ?? []);
      if (year?.length === 1 && da[0] === year[0] && da.length > 1) return { ...item, issued: { 'date-parts': [da] } };
      const note = /^C1 {2}- Full publication date: (.+)$/m.exec(body)?.[1];
      const issued = note && published(note, item.issued);
      return issued ? { ...item, issued } : item;
    });
}

// The tags whose repeats the plugin reads as a list: names, keywords and ISSNs or ISBNs. It stops on a repeat of a
// date or a DOI, which would refuse the file, so the first one stands for any other tag.
const LISTS = /^(?:AU|A[1-4]|ED|C4|TA|KW|SN)$/;

// A record's fields by tag, a repeated tag as a list. The plugin reads the lines itself, but it glues a line that
// isn't a tag to the last value, which turns a list (AU, AU) into one string, and it cuts a value at any "  - "
// inside it.
function fields(body: string): Record<string, string | string[]> {
  const found = new Map<string, string[]>();
  let last: string[] | undefined;
  for (const line of body.split('\n').map((l) => l.trim())) {
    const m = /^([A-Z][A-Z0-9]) {2}-(?: (.*))?$/s.exec(line);
    if (!m) {
      if (last && line) last[last.length - 1] += ` ${line}`;
      continue;
    }
    const [, tag = '', value = ''] = m;
    if (!value.trim()) {
      last = undefined;
      continue;
    }
    last = found.get(tag) ?? [];
    found.set(tag, last);
    // The plugin maps no field of a WEB record, though it names the type; ELEC is the same webpage.
    last.push(
      tag === 'TY'
        ? value
            .toUpperCase()
            .replace(/^JOURN$/, 'JOUR')
            .replace(/^WEB$/, 'ELEC')
        : value,
    );
  }
  return Object.fromEntries(
    [...found].map(([tag, v]) => [tag, v.length === 1 || !LISTS.test(tag) ? (v[0] as string) : v]),
  );
}

// Year, month and day by position, up to the first one missing, zero or impossible ("2020/00/00/" is a
// year; "2020//09/" too, not September).
function datePart(p: unknown[]): number[] {
  const out: number[] = [];
  for (const [i, max] of [9999, 12, 31].entries()) {
    const raw = p[i];
    const v = typeof raw === 'string' ? (/^\s*\d+\s*$/.test(raw) ? Number(raw) : Number.NaN) : Number(raw);
    if (!Number.isInteger(v) || v < 1 || v > max) break;
    out.push(v);
  }
  return out;
}

function published(note: string, issued: unknown) {
  const year = Number(/\b(\d{4})\b/.exec(note)?.[1]);
  const parts = (issued as { 'date-parts'?: number[][] } | undefined)?.['date-parts'];
  if (!year || (parts && parts[0]?.[0] !== year) || (parts?.[0]?.length ?? 0) > 1) return undefined;
  const words = note.toLowerCase().match(/[a-z]+/g) ?? [];
  const season = words.map((w) => SEASONS[w]).find(Boolean);
  if (season) return { 'date-parts': [[year]], season };
  const months = words.map((w) => MONTHS.findIndex((m) => w.length >= 3 && m.startsWith(w)) + 1).filter((m) => m > 0);
  return months.length ? { 'date-parts': months.slice(0, 2).map((m) => [year, m]) } : undefined;
}
