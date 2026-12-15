// Blind paraphrase (concept, Note-taking; plan V9 item 2): the phrases a paraphrase shares with its original,
// shown to the student, never scored. A phrase is three or more words in a row that appear in the same order in
// the original. Names, dates and numbers don't count toward the three: a paraphrase has to keep them.
// ponytail: exact word runs after case and punctuation folding; a stemmer would catch "expanded" for "expands",
// add one if students slip past this way.

const MIN = 3;
const MONTHS = new Set(
  'january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec'.split(
    ' ',
  ),
);

interface Word {
  key: string; // folded for matching
  start: number;
  end: number;
  kept: boolean; // a name, date or number: shared, but not counted
}

function words(text: string): Word[] {
  const out: Word[] = [];
  let sentenceStart = true;
  for (const s of new Intl.Segmenter('en', { granularity: 'word' }).segment(text)) {
    if (!s.isWordLike) {
      if (/[.!?]/.test(s.segment)) sentenceStart = true;
      continue;
    }
    const key = s.segment.toLowerCase().replace(/[’']/g, '');
    const name = !sentenceStart && /^\p{Lu}/u.test(s.segment);
    out.push({ key, start: s.index, end: s.index + s.segment.length, kept: /\d/.test(key) || MONTHS.has(key) || name });
    sentenceStart = false;
  }
  return out;
}

// [start, end) ranges of the paraphrase, in order, that repeat the original.
export function overlaps(original: string, paraphrase: string): [number, number][] {
  const a = words(original);
  const b = words(paraphrase);
  // The longest run shared with the original ending at each word of b (classic DP; a quote and a note are short).
  const covered = new Array<boolean>(b.length).fill(false);
  let prev = new Array<number>(a.length + 1).fill(0);
  for (let j = 0; j < b.length; j++) {
    const cur = new Array<number>(a.length + 1).fill(0);
    for (let i = 0; i < a.length; i++) if (a[i]?.key === b[j]?.key) cur[i + 1] = (prev[i] ?? 0) + 1;
    const len = Math.max(...cur);
    const run = b.slice(j - len + 1, j + 1);
    if (run.filter((w) => !w.kept).length >= MIN) covered.fill(true, j - len + 1, j + 1);
    prev = cur;
  }
  const out: [number, number][] = [];
  for (let j = 0; j < b.length; j++) {
    if (!covered[j]) continue;
    let e = j;
    while (covered[e + 1]) e++;
    out.push([(b[j] as Word).start, (b[e] as Word).end]);
    j = e;
  }
  return out;
}
