import { describe, expect, it } from 'vitest';
import notesFile from '../../../fixtures/anchoring/notes-v1.json';
import stored from '../../../fixtures/anchoring/pagetext-e1.json';
import { type Anchor, type Placement, reanchor } from './anchor';

const texts = stored as Record<string, string[]>;
const notes = notesFile.notes as (Anchor & { id: string; pdf: string; kind: string })[];

// A normalization change: a line-end hyphen between letters joined ("ther-\nmally" → "thermally"), every
// other line end a space, and a new first line on every page (an extractor that now keeps a running
// header). `edited` adds a sentence at the middle of the page and drops the word at three quarters.
// `map` takes each stored offset to the new one, so the expected positions come from the change itself,
// never from the matcher.
function perturb(t: string, page: number, edited = false) {
  let out = `Page ${page}\n`;
  const map: number[] = [];
  const insert = edited ? t.indexOf(' ', t.length >> 1) : -1;
  const drop = edited ? /\S+ /.exec(t.slice((t.length * 3) >> 2)) : null;
  const dropFrom = drop ? ((t.length * 3) >> 2) + drop.index : -1;
  for (let i = 0; i < t.length; i++) {
    if (i === insert) out += ' An inserted sentence of new words.';
    map[i] = out.length;
    if (drop && i >= dropFrom && i < dropFrom + drop[0].length) continue;
    const c = t[i] as string;
    if (c === '-' && t[i + 1] === '\n' && /\p{L}/u.test(t[i - 1] ?? '') && /\p{L}/u.test(t[i + 2] ?? '')) {
      map[++i] = out.length;
      continue;
    }
    out += c === '\n' ? ' ' : c;
  }
  map[t.length] = out.length;
  return { text: out, map };
}

type Outcome = 'position' | 'recovered' | 'unplaced' | 'wrong';

// Placed right: the expected page, and each range's ends within two characters of the expected ones.
function judge(p: Placement | null, page: number, expected: { start: number; end: number }[]): Outcome {
  if (!p) return 'unplaced';
  const right =
    p.page === page &&
    p.ranges.length === expected.length &&
    p.ranges.every(
      (r, i) => Math.abs(r.start - (expected[i]?.start ?? -9)) <= 2 && Math.abs(r.end - (expected[i]?.end ?? -9)) <= 2,
    );
  if (!right) return 'wrong';
  return p.how === 'position' ? 'position' : 'recovered';
}

function run(condition: 'pinned' | 'perturbed' | 'uneven') {
  const live: Record<string, { text: string; map: number[] }[]> = {};
  const same = (t: string) => ({ text: t, map: [...Array(t.length + 1).keys()] });
  for (const [pdf, pages] of Object.entries(texts))
    live[pdf] = pages.map((t, i) =>
      condition === 'pinned' || (condition === 'uneven' && i % 2 === 0)
        ? same(t)
        : perturb(t, i + 1, condition === 'uneven'),
    );
  const counts: Record<Outcome, number> = { position: 0, recovered: 0, unplaced: 0, wrong: 0 };
  const wrong: string[] = [];
  const t0 = performance.now();
  const placed = notes.map((n) =>
    reanchor(
      (live[n.pdf] ?? []).map((p) => p.text),
      n,
    ),
  );
  const ms = performance.now() - t0;
  for (const [i, n] of notes.entries()) {
    const map = live[n.pdf]?.[n.page - 1]?.map ?? [];
    const expected = n.ranges.map((r) => ({ start: map[r.start] ?? -1, end: map[r.end] ?? -1 }));
    const o = judge(placed[i] ?? null, n.page, expected);
    counts[o]++;
    if (o === 'wrong') wrong.push(n.id);
  }
  return { counts, wrong, ms };
}

// Plan V4 exit, the design's v1 anchoring gate. The third condition, the next PDF.js minor, waits for one:
// 6.5.438 is the newest release.
describe('v1 anchoring gate: 200 notes', () => {
  it('has 200 notes, 80 of them on words that occur again nearby', () => {
    expect(notes).toHaveLength(200);
    expect(notes.filter((n) => n.kind === 'repeated')).toHaveLength(80);
  });

  it('under the pinned extractor every note is where it was stored', () => {
    const { counts } = run('pinned');
    expect(counts).toEqual({ position: 200, recovered: 0, unplaced: 0, wrong: 0 });
  });

  it('under a perturbed normalization no note lands on the wrong words, and 200 re-anchor in under 1 s', () => {
    const { counts, wrong, ms } = run('perturbed');
    console.log('perturbed normalization', counts, `${Math.round(ms)} ms`);
    expect(wrong).toEqual([]);
    // Frozen: a matcher without its search and fuzzy steps would leave 198 of these unplaced.
    expect(counts).toEqual({ position: 2, recovered: 198, unplaced: 0, wrong: 0 });
    expect(ms).toBeLessThan(1000);
  });

  it('with only every other page changed, and words added and dropped there, no note lands on the wrong words', () => {
    const { counts, wrong, ms } = run('uneven');
    console.log('uneven change', counts, `${Math.round(ms)} ms`);
    expect(wrong).toEqual([]);
    expect(counts).toEqual({ position: 127, recovered: 72, unplaced: 1, wrong: 0 });
    expect(ms).toBeLessThan(1000);
  });
});

describe('reanchor', () => {
  const at = (pages: string[], a: Partial<Anchor> & { exact: string }) =>
    reanchor(pages, { page: 1, ranges: [{ start: 0, end: a.exact.length }], prefix: '', suffix: '', ...a });

  it('takes the occurrence whose stored context matches, not the first', () => {
    const page = 'the cat sat on the mat. the dog sat on the mat.';
    const second = page.lastIndexOf('sat on the mat');
    const moved = `Page 1\n${page}`;
    const p = at([moved], {
      exact: 'sat on the mat',
      ranges: [{ start: second, end: second + 14 }],
      prefix: 'the dog ',
    });
    expect(p).toEqual({ how: 'exact', page: 1, ranges: [{ start: second + 7, end: second + 21 }] });
  });

  it('finds the words on a page nearby, then with a few edits, and gives up past 15%', () => {
    const words = 'a passage that moved to the next page';
    expect(at(['nothing here', `x ${words}`], { exact: words })).toMatchObject({ how: 'exact', page: 2 });
    expect(at([`x a pas-\nsage that moved to the next page`], { exact: words })).toMatchObject({
      how: 'fuzzy',
      page: 1,
    });
    expect(at(['an entirely different page of text here'], { exact: words })).toBeNull();
  });

  it('a near-exact passage on its own page beats the same words exactly on another', () => {
    const was = 'specific heat capa-\ncity of the dilute gas';
    const p = at(['the specific heat capacity of the dilute gas', 'x', 'y', 'z', 'w', `old ${was}`], {
      exact: was,
      ranges: [{ start: 4, end: 4 + was.length }],
    });
    expect(p).toMatchObject({ how: 'fuzzy', page: 1 });
    expect(
      at(['at l.52 eV the line', 'a', 'b', 'c', 'at 1.52 eV'], { exact: '1.52 eV', ranges: [{ start: 3, end: 10 }] }),
    ).toMatchObject({
      page: 1,
    });
  });

  it('compares nearby pages by their context, and leaves a changed passage far away unplaced', () => {
    const words = 'the same sentence on three pages';
    const p = at([`before ${words} after`, 'page two now says something else', `left ${words} right`], {
      page: 2,
      exact: words,
      ranges: [{ start: 5, end: 5 + words.length }],
      prefix: 'left ',
      suffix: ' right',
    });
    expect(p).toMatchObject({ how: 'exact', page: 3 });
    // Far away only the exact words count: a short quote would find look-alikes ("1.53 eV" for "1.52 eV").
    expect(at(['one', 'two', 'three', 'a passage that movad far'], { exact: 'a passage that moved far' })).toBeNull();
    expect(at(['at 2.0 K', 'b', 'c', 'at 1.53 eV'], { exact: '1.52 eV', ranges: [{ start: 3, end: 10 }] })).toBeNull();
    expect(
      at(['one', 'two', 'three', 'x a passage that moved far'], { exact: 'a passage that moved far' }),
    ).toMatchObject({
      how: 'exact',
      page: 4,
    });
  });

  it('places a later range close to where the first one’s move puts it, over a nearer exact copy', () => {
    // The second range belongs 30 characters after the first, edited once; an exact copy sits 19 before it.
    const now = `Head\n${'first part'.padEnd(11, ' ')}and the second ${''.padEnd(4)}and the secand`;
    const head = now.indexOf('first part');
    const want = head + 30;
    expect(now.slice(want, want + 14)).toBe('and the secand');
    const p = at([now], {
      exact: 'first part\nand the second',
      ranges: [
        { start: 0, end: 10 },
        { start: 30, end: 44 },
      ],
    });
    expect(p?.ranges[1]).toEqual({ start: want, end: want + 14 });
  });

  it('a first range alone on its page tries the next page, where the whole passage is', () => {
    const p = at(['first part only here', `x ${'first part'.padEnd(30, ' ')}and the second`], {
      exact: 'first part\nand the second',
      ranges: [
        { start: 0, end: 10 },
        { start: 30, end: 44 },
      ],
    });
    expect(p).toMatchObject({ page: 2, ranges: [{ start: 2 }, { start: 32 }] });
  });

  it('places a later range where the first one’s move puts it, not on a copy of its words elsewhere', () => {
    // Stored: "first part" at 0 and "and the second" at 30. Now a header moved both, the second has one
    // edit, and an exact copy of it sits before them.
    const now = `and the second. Head\n${'first part'.padEnd(30, ' ')}and the secand`;
    const p = at([now], {
      exact: 'first part\nand the second',
      ranges: [
        { start: 0, end: 10 },
        { start: 30, end: 44 },
      ],
    });
    const head = now.indexOf('first part');
    expect(p?.ranges).toEqual([
      { start: head, end: head + 10 },
      { start: head + 30, end: head + 44 },
    ]);
  });

  it('a range is never placed over another one, and an empty quote finds nothing', () => {
    const was = `${'alpha beta gamma delta'.padEnd(40, ' ')}beta continues on`;
    const p = at([`Page 1\n${was.replace('beta continues', 'Beta continues')}`], {
      exact: 'alpha beta gamma delta\nbeta',
      ranges: [
        { start: 0, end: 22 },
        { start: 40, end: 44 },
      ],
    });
    // "beta" exactly is only inside the first range now; the second range's own words ("Beta") are past 15%.
    expect(p).toBeNull();
    expect(at(['abc'], { page: 3, exact: '', ranges: [{ start: 0, end: 0 }] })).toBeNull();
  });

  it('places each range of a passage across a column break on its own', () => {
    // Stored: "left ends here." at 0 and "The right one" at 40; the new text moved both.
    const page = `${'left ends here.'.padEnd(40, ' ')}The right one carries on`;
    const moved = `Header\n${page}`;
    const p = at([moved], {
      exact: 'left ends here.\nThe right one',
      ranges: [
        { start: 0, end: 15 },
        { start: 40, end: 53 },
      ],
    });
    expect(p).toEqual({
      how: 'exact',
      page: 1,
      ranges: [
        { start: 7, end: 22 },
        { start: 47, end: 60 },
      ],
    });
  });
});
