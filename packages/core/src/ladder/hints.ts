// Question suggestions and the thesis's required terms (concept, Questions and thesis; plan V9 item 3). Quotato
// checks the student's wording and never writes it: each hint names a pattern, the student decides.

export type QuestionHint = 'yesNo' | 'noHowWhy' | 'noTimeOrPlace' | 'tooBroad';

const YES_NO = /^(did|was|were|is|are|do|does|has|have|had|can|could|will|would|should)\b/i;
const HOW_WHY = /\b(how|why)\b/i;
// A year, a decade or a century ("1924", "1920s", "19th century"), or a capitalised word past the first: a place,
// a people, a law.
const TIME = /\b(\d{3,4}s?|\d{1,2}(st|nd|rd|th)[- ]century)\b/i;
const NAME = /\s\p{Lu}/u;

export function questionHints(text: string): QuestionHint[] {
  const q = text.trim();
  if (!q) return [];
  const out: QuestionHint[] = [];
  // A yes/no opener is the more specific of the two; one nudge, not two.
  if (YES_NO.test(q)) out.push('yesNo');
  else if (!HOW_WHY.test(q)) out.push('noHowWhy');
  if (!TIME.test(q) && !NAME.test(q.replace(/\sI\b/g, ' i'))) out.push('noTimeOrPlace');
  if ((q.match(/\band\b/gi) ?? []).length >= 3) out.push('tooBroad');
  return out;
}

// The project's required terms (NHD's yearly theme words) the thesis doesn't use yet, as the project spells them.
export function missingTerms(terms: string[], thesis: string): string[] {
  const words = new Set(thesis.toLowerCase().match(/\p{L}+/gu) ?? []);
  // "influenced" uses "influence", "changes" uses "change": a term counts if a word starts with it.
  return terms.filter(
    (t) =>
      !t
        .toLowerCase()
        .split(/\s+/)
        .every((w) => [...words].some((x) => x.startsWith(w))),
  );
}
