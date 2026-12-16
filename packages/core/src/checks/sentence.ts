import type { Finding, Patch } from './engine';

// MLA and Chicago keep articles, coordinating conjunctions and prepositions lowercase unless they start or end
// the title or follow a colon or a hyphen.
// Both styles lowercase a preposition whatever its length (MLA 9 1.2, CMOS 8.159).
export const MINOR = new Set(
  [
    'a an the and but for nor or so yet as',
    'about above across after against along among around at before behind below beneath beside between beyond by',
    'down during except from in inside into like near of off on onto over past per since through to toward under',
    'until up upon via with within without',
  ]
    .join(' ')
    .split(' '),
);
// A stored title is CSL markup: its text escaped (&amp;) and maybe a tag (<i>). Only the words are read or recased;
// a nocase span is the student's own case, kept whole.
export const MARKUP = /<span class="nocase">.*?<\/span>|<[^>]*>|&#?\w+;/g;
export const TOKEN = /<span class="nocase">.*?<\/span>|<[^>]*>|&#?\w+;|[\p{L}\p{N}][\p{L}\p{N}'’]*/gu;
export const isMarkup = (w: string) => w[0] === '<' || w[0] === '&';

export const cutAtColon = (title: string) => (title.includes(': ') ? title.slice(0, title.indexOf(': ')) : undefined);

// A word starts a sentence of the title when it is first, or follows a colon, a dash or a closing ? or !.
const starts = (title: string, at: number, first?: number) =>
  at === first || /[:?!—]\s*$/.test(title.slice(0, at).replace(MARKUP, ''));
// Words sentence case may keep as written: an acronym (two capitals or more), a lone capital (I, an initial).
const kept = (w: string) => w === w.toUpperCase() && /\p{L}/u.test(w) && (w.length === 1 || /\p{Lu}{2}/u.test(w));

// The words of a title, as TOKEN reads them, that a conversion to sentence case would lowercase and that might be
// proper nouns, as the title writes them: capitalized, not starting a sentence, not an acronym, not a word title case lowercases anyway.
// ponytail: this lists every candidate, never guesses which are names (VD7); a name list could rank them.
export function properNouns(title: string): string[] {
  const words = [...title.matchAll(TOKEN)].filter((m) => !isMarkup(m[0]));
  const all = title.replace(MARKUP, ' ') === title.replace(MARKUP, ' ').toUpperCase();
  const seen = new Map<string, string>();
  for (const m of words) {
    const w = m[0];
    const lower = w.toLowerCase();
    // A word that starts a sentence keeps its capital whatever the student ticks, but it may still be a name.
    if (MINOR.has(lower) || (!all && kept(w))) continue;
    if (/^\p{Lu}/u.test(w) && !seen.has(lower))
      seen.set(lower, all ? (lower[0] as string).toUpperCase() + lower.slice(1) : w);
  }
  return [...seen.values()];
}

// A title in title case: nearly every main word capitalized. Counts the words sentence case would lowercase and
// needs three, so a short proper title ("The Bedford Boys") is the student's to decide.
export function titleCased(title: string): boolean {
  const words = [...title.matchAll(TOKEN)].filter((m) => !isMarkup(m[0]) && /\p{L}/u.test(m[0]));
  const main = words.filter(
    (m) => !starts(title, m.index, words[0]?.index) && !MINOR.has(m[0].toLowerCase()) && !kept(m[0]),
  );
  return main.length >= 3 && main.filter((m) => /^\p{Lu}/u.test(m[0])).length >= main.length * 0.8;
}

// Sentence case: a capital on the first word and after a colon, acronyms and the words the student confirmed as
// proper nouns (`keep`, compared without case) as written; every other word lowercase.
export function sentenceCase(title: string, keep: Iterable<string> = []): string {
  const confirmed = new Set([...keep].map((w) => w.toLowerCase()));
  const words = [...title.matchAll(TOKEN)].filter((m) => !isMarkup(m[0]));
  const all = title.replace(MARKUP, ' ') === title.replace(MARKUP, ' ').toUpperCase();
  return title.replace(TOKEN, (w: string, at: number) => {
    if (isMarkup(w)) return w;
    const lower = w.toLowerCase();
    if (!all && kept(w)) return w;
    if (starts(title, at, words[0]?.index)) return (lower[0] as string).toUpperCase() + lower.slice(1);
    return confirmed.has(lower) ? (lower[0] as string).toUpperCase() + lower.slice(1) : lower;
  });
}

// The patch for a finding with a queue, once the student has ticked the proper nouns.
export function confirmedFix(f: Finding, keep: string[]): Patch[] {
  const title = sentenceCase(f.detail ?? '', keep);
  return (f.fix ?? []).map((p) =>
    p.variable === 'title'
      ? { ...p, value: title }
      : p.variable === 'title-short'
        ? { ...p, value: cutAtColon(title) }
        : p,
  );
}
