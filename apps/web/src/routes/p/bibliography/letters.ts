// A reference list is alphabetical, so a long one is read by letter. The letter is the first one printed. An entry that
// opens with a dash for the author it shares with the one above stays in that one's letter.
const SAME = /^[^\p{L}\p{N}—―⸺⸻]*[—―⸺⸻]{2,}/u;

export function letterOf(text: string, above = '#'): string {
  if (SAME.test(text)) return above;
  const s = text.trim().replace(/^[^\p{L}\p{N}]+/u, '');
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
