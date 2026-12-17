// A reference list is alphabetical, so a long one is read by letter. The letter is the first one printed, except that a
// title standing in for the author is filed past its article, the way the style sorts it.
const ARTICLE = /^(?:the|a|an)\s+(?=\p{L})/iu;

export function letterOf(text: string, titleLed = false): string {
  let s = text.trim().replace(/^[^\p{L}\p{N}]+/u, '');
  if (titleLed) s = s.replace(ARTICLE, '');
  const first = [...s.normalize('NFD')][0] ?? '';
  return /\p{L}/u.test(first) ? first.toLocaleUpperCase() : '#';
}

export type Run<T> = { key: string; letter: string; rows: T[] };

// Consecutive entries under one letter, in the order given. A letter that comes back later (a title filed under one
// letter that opens with another) is a run of its own, so the list never moves an entry out of the style's order.
export function runsOf<T>(rows: T[], letter: (row: T) => string, prefix = ''): Run<T>[] {
  const out: Run<T>[] = [];
  const seen = new Map<string, number>();
  for (const row of rows) {
    const l = letter(row);
    const last = out.at(-1);
    if (last?.letter === l) {
      last.rows.push(row);
      continue;
    }
    const n = seen.get(l) ?? 0;
    seen.set(l, n + 1);
    out.push({ key: `${prefix}${l}${n ? `-${n}` : ''}`, letter: l, rows: [row] });
  }
  return out;
}
