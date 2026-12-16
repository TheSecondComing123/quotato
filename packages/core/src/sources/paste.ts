import type { CslItem } from '../model/types';
import { parseDate, parseName } from './ingest';
import { decodeEntities, sanitize } from './sanitize';

// Plan V3: a pasted Works Cited or Bibliography, split into one review-queue item per entry. Each keeps
// the text as pasted; `csl` is a first reading of MLA 9 or Chicago 17 the student checks before adding.
export type PastedEntry = { text: string; csl: Omit<CslItem, 'id'> };

const I = '\uE000'; // italics start
const J = '\uE001'; // italics end
const HEADING = /^(annotated )?(works cited|works consulted|bibliography|references|(primary|secondary) sources)$/i;

// The clipboard's HTML (one block per entry, italics kept) or, without it, its plain text (one line per
// entry). Only italics survive from the HTML, as marks; nothing of it is ever rendered.
export function splitBibliography(text: string, html?: string): PastedEntry[] {
  const marked = html
    ? decodeEntities(
        html
          .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
          .replace(/<span[^>]*font-style:\s*italic[^>]*>([^<]*)<\/span>/gi, `${I}$1${J}`)
          .replace(/<(i|em)\b[^>]*>/gi, I)
          .replace(/<\/(i|em)>/gi, J)
          .replace(/<br\b[^>]*>|<\/(p|div|li|h\d)>/gi, '\n')
          .replace(/<[^>]*>/g, ''),
      )
    : text;
  return marked
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').replaceAll(`${J}${I}`, '').trim())
    .filter((l) => l.replace(/[\uE000\uE001]/g, '') && !HEADING.test(l.replace(/[\uE000\uE001]/g, '')))
    .map((l) => ({ text: l.replace(/[\uE000\uE001]/g, ''), csl: sanitized(readEntry(sanitize(l))) }));
}

// readEntry cuts its fields out of the sanitized line, which can leave a tag without its partner ("<i>A. B</i>"
// gives "<i>A"). The csl is stored as it is, and a backup holds only strings sanitize leaves alone (F013).
const sanitized = <T>(v: T): T =>
  (typeof v === 'string'
    ? sanitize(v)
    : Array.isArray(v)
      ? v.map(sanitized)
      : v && typeof v === 'object'
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sanitized(x)]))
        : v) as T;

const ROLE = /,\s*(director|editor|translator|performer|creator|narrator|host|producer)s?\.?$/i;
// A role CSL has a variable for; the rest stay authors.
const ROLE_VARS: Record<string, string> = { director: 'director', editor: 'editor', translator: 'translator' };
const CREDIT = /^(directed|interview(ed)?|edited|translated|posted|uploaded|performed|narrated|produced|written)\b/i;
const VIDEO_SITES = new Set(['YouTube', 'Vimeo']);
const URL_TOKEN = /^(https?:\/\/)?[\w-]+(\.[\w-]+)*\.[a-z]{2,}(\/\S*)?$/i;
const DATE =
  /\b(?:c\.\s*)?(?:(?:spring|summer|fall|autumn|winter)\s+\d{4}|\d{1,2} [A-Z][a-z]+\.? \d{4}|[A-Z][a-z]+\.? \d{1,2}, \d{4}|[A-Z][a-z]+\.? \d{4}|\d{4})\b/gi;

function readEntry(line: string): Omit<CslItem, 'id'> {
  const out: Record<string, unknown> = {};
  let rest = line;

  // Authors: up to the first sentence end that isn't an initial, when what follows is a title or the names
  // have a comma ("Family, Given").
  for (const m of rest.matchAll(/\.\s+/g)) {
    const before = rest.slice(0, m.index);
    const next = rest.slice(m.index + m[0].length);
    const titled = /^[“"\uE000]/.test(next);
    if (/(^|[\s,])[A-Z]$/.test(before) && !titled) continue;
    if (/^[“"\uE000]/.test(before) || (!before.includes(',') && !titled)) break;
    const full = /\s[A-Z]$/.test(before) ? `${before}.` : before;
    const role = ROLE_VARS[full.match(ROLE)?.[1]?.toLowerCase() ?? ''] ?? 'author';
    const names = full.replace(ROLE, '').replace(/,?\s*et al\.?$/i, '');
    const parts = names.split(/,\s*and\s+|\s+and\s+|,\s*/).filter(Boolean);
    out[role] =
      parts.length === 1
        ? [{ literal: parts[0] }]
        : [parseName(`${parts[0]}, ${parts[1]}`), ...parts.slice(2).map((p) => parseName(p))];
    rest = next;
    break;
  }

  // Title: quoted or italic. Anything else first (Letter to …, Cartoon) is a description, not a title.
  const quoted = rest.match(/^[“"](.+?)[.,]?[”"]\s*/);
  const italic = rest.match(/^\uE000(.+?)\uE001\.?\s*/);
  const t = quoted ?? italic;
  if (t) {
    out.title = t[1];
    rest = rest.slice(t[0].length);
  } else if (!line.includes('\uE000')) {
    // Plain text has no italics: a book's title is the sentence after the names, when an imprint follows.
    const [first = '', ...after] = rest.split(/\.\s+/);
    if (first && IMPRINT.test(after.join('. ')) && !DESCRIPTION.test(first) && !/^\d/.test(first)) {
      out.title = first;
      rest = after.join('. ');
    }
  }

  // The URL is the last word, when it looks like one; MLA leaves out the scheme.
  const words = rest.split(' ');
  const last = (words.at(-1) ?? '').replace(/\.$/, '');
  if (URL_TOKEN.test(last) && (last.includes('/') || /^(https?:|www\.)/.test(last))) {
    out.URL = /^https?:/.test(last) ? last : `https://${last}`;
    rest = words.slice(0, -1).join(' ');
  }

  // Container: the first italic run left, or in Chicago a website's name set roman right after a quoted
  // title, or a video site.
  const segments = rest.split(/\.\s+/).map((s) => s.trim());
  const run = rest.match(/\uE000(.+?)\uE001/);
  const site = quoted && out.URL && segments[0] && !/\d/.test(segments[0]) && !CREDIT.test(segments[0]);
  const container = run?.[1] ?? (site ? segments[0] : segments.find((s) => VIDEO_SITES.has(s)));
  if (container) out['container-title'] = container.replace(/[.,]$/, '');
  // A journal set roman, as plain text has it, after a quoted title: "Quarterly 22, no. 4 (1992)" (Chicago)
  // or "Review, vol. 64, no. 1" (MLA).
  const roman =
    quoted && !run
      ? (rest.match(/^\s*([^.\d“"][^.]*?)\s+(\d+)(?:,\s*no\.\s*(\w+))?\s*\(/) ??
        rest.match(/^\s*([^.,\d“"][^.,]*?),\s*vol\.\s*(\w+)(?:,\s*no\.\s*(\w+))?/i))
      : null;
  if (roman?.[1] && !out['container-title']) {
    out['container-title'] = roman[1];
    out.volume = roman[2];
    if (roman[3]) out.issue = roman[3];
  }

  const plain = rest.replace(/[\uE000\uE001]/g, '');
  const vol =
    plain.match(/\bvol\.\s*(\w+)(?:,\s*no\.\s*(\w+))?/i) ??
    (run ? rest.slice((run.index ?? 0) + run[0].length).match(/^\s*(\d+),\s*no\.\s*(\w+)/) : null);
  if (vol && !roman) {
    out.volume = vol[1];
    if (vol[2]) out.issue = vol[2];
  }

  for (const m of plain.matchAll(DATE)) {
    const d = parseDate(m[0]);
    const year = d?.['date-parts']?.[0]?.[0];
    if (year && year >= 1000 && year <= 2100) {
      out.issued = d;
      break;
    }
  }

  const pages = plain.match(/(?:\bpp?\.\s*|\):\s*)(\d+(?:[–-]\d+)?)/);
  if (pages?.[1]) out.page = pages[1];

  out.type = guessType(out, plain);
  // A book's publisher, and in Chicago its city, before the year: "Cambridge: Da Capo Press, 2003."
  const imprint = out.type === 'book' ? plain.trim().match(IMPRINT) : null;
  if (imprint?.[2]) {
    out.publisher = imprint[2];
    if (imprint[1]) out['publisher-place'] = imprint[1];
  }
  return out as Omit<CslItem, 'id'>;
}

// A book's imprint: "Berkley, 1996" (MLA) or "Washington, DC: Beacon Press, 2020" (Chicago), a volume first.
const IMPRINT = /^(?:vol\.\s*\w+,\s*)?(?:([^:.]+?):\s*)?([^,:]+?),\s*\d{4}\b/i;

// What a student writes in place of a title for an untitled work (Letter to …, Cartoon).
const DESCRIPTION =
  /^(?:(?:telephone|e-?mail|video|personal) )?(?:letter|interview|speech|cartoon|photograph|map|painting|review|directed by)\b/i;

// A starting point for the review queue's kind; the student checks it.
function guessType(f: Record<string, unknown>, rest: string) {
  if (/\binterview\b/i.test(rest)) return 'interview';
  if (/^letter\b/i.test(rest)) return 'personal_communication';
  if (/^speech\b/i.test(rest)) return 'speech';
  if (f.director || /\bdirected by\b/i.test(rest)) return 'motion_picture';
  if (f.volume && f['container-title']) return 'article-journal';
  if (f['container-title'] && f.URL) return 'webpage';
  if (f['container-title']) return 'article-magazine';
  return f.title && !f.URL ? 'book' : 'document';
}
