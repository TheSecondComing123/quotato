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
const SEASONS: Record<string, number> = { spring: 1, summer: 2, fall: 3, autumn: 3, winter: 4 };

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

// An import file by what it holds: CSL-JSON, RIS (JSTOR, EBSCO, Zotero, ...) or BibTeX.
export function readImport(text: string): Result<Ingested[]> {
  if (/^\s*[[{]/.test(text)) return readCslJson(text);
  try {
    if (/^TY {2}- /m.test(text)) return readItems(ris(text), 'ris');
    if (/^\s*@\w+\s*[{(]/m.test(text)) return readItems(plugins.input.chain(text, as('@biblatex/text')), 'bibtex');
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
  const ids = (v: unknown) => (typeof v === 'string' ? v.split(/[\s,]+/).filter(Boolean) : []);
  if (rest.ISSN) rest.ISSN = ids(rest.ISSN).join(', ');
  if (rest.ISBN) rest.ISBN = ids(rest.ISBN)[0];
  if (rest.type === 'article-journal') {
    delete rest.publisher;
    delete rest['publisher-place'];
  }
  return rest;
}

// One record at a time, so each keeps its own dates. The plugin takes a chapter's date from PY, the year
// alone, over Zotero's full DA. JSTOR puts the season or months of an issue only in its C1 note ("Full
// publication date: Fall, 1992", "Jul. - Aug., 1997").
// A record runs from its TY line to the next one, so one missing its ER can't swallow the next; a tag
// indented by an exporter counts as written at the line's start. Each must read as exactly one source.
function ris(text: string): unknown[] {
  return text
    .replace(/^[ \t]+(?=[A-Z][A-Z0-9] {2}-)/gm, '')
    .split(/^(?=TY {2}- )/m)
    .filter((r) => r.startsWith('TY  - '))
    .map((r, i) => {
      const items = plugins.input.chain(`${r.replace(/^ER {2}-.*$/gm, '')}\nER  - \n`, as('@ris/file'));
      if (items.length !== 1) throw new Error(`record ${i + 1} isn't one source`);
      // "2020/00/00/": a zero month or day is one the file doesn't give, in the plugin's date or ours.
      const known = <T>(p: T[]) => {
        const zero = p.findIndex((x) => Number(x) === 0);
        return zero < 0 ? p : p.slice(0, zero);
      };
      const parsed = items[0];
      const dates = parsed?.issued?.['date-parts'];
      const item = dates ? { ...parsed, issued: { ...parsed.issued, 'date-parts': dates.map(known) } } : parsed;
      const year = item?.issued?.['date-parts']?.[0];
      const da = known(/^DA {2}- (\d{4})\/(\d{2})?\/?(\d{2})?/m.exec(r)?.slice(1).filter(Boolean).map(Number) ?? []);
      if (year?.length === 1 && da[0] === year[0] && da.length > 1) return { ...item, issued: { 'date-parts': [da] } };
      const note = /^C1 {2}- Full publication date: (.+)$/m.exec(r)?.[1];
      const issued = note && published(note, item?.issued);
      return issued ? { ...item, issued } : item;
    });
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
