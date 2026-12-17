import { sanitize } from './sanitize';

export type Name = {
  family?: string;
  given?: string;
  literal?: string;
  suffix?: string;
  'non-dropping-particle'?: string;
};
export type CslDate = { 'date-parts'?: number[][]; season?: number | string; circa?: true; literal?: string };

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
  // A space inside a tag ("span class") is no word boundary. One pass: a lookahead past every space is quadratic.
  const words = s.match(/(?:<[^<>]*>|[^ ])+/g) ?? [s];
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

// citeproc throws on a range whose ends differ in precision ([[2020], [2021, 3]]): both keep what the shorter has.
export function atOnePrecision(parts: number[][]): number[][] {
  const keep = Math.min(...parts.map((p) => p.length));
  return parts.map((p) => p.slice(0, keep));
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// No prototype: a word from a file ("constructor") is not a key.
export const SEASONS = new Map([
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
