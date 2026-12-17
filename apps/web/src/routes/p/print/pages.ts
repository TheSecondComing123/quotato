// How long the printout is, before it prints: the height of each block on a Letter page with 1 inch margins (a text
// box 6.5 by 9 in, 624 by 864 px), by how many lines its words take. The rates were fitted to what Chromium made of
// three projects (99, 14 and 11 pages, estimated 100, 14 and 9); it is an estimate, and the screen says "about".
const PAGE = 864;
const GAP = 16; // between blocks
const LINES = { quote: [78, 26], thought: [84, 22], cite: [96, 18], entry: [84, 20], note: [84, 20] } as const;
const lines = (chars: number, kind: keyof typeof LINES) =>
  chars ? Math.ceil(chars / LINES[kind][0]) * LINES[kind][1] : 0;
const WASTE = 1.04; // blocks that won't split leave a little of each page empty

export type Printout = {
  notes: { quote: number; thought: number; cite: number }[];
  entries: { text: number; annotation: number }[];
  questions: number;
  sections: number;
};

export function pagesOf(p: Printout): number {
  let h = 100; // the title and the first heading
  h += p.questions * 22 + p.sections * 58;
  for (const n of p.notes)
    h += lines(n.quote, 'quote') + (n.thought ? 8 + lines(n.thought, 'thought') : 0) + 8 + lines(n.cite, 'cite') + GAP;
  for (const e of p.entries) h += lines(e.text, 'entry') + (e.annotation ? 4 + lines(e.annotation, 'note') : 0) + GAP;
  return Math.max(1, Math.round((h / PAGE) * WASTE));
}
