import { describe, expect, it } from 'vitest';
import stored from '../../../fixtures/anchoring/pagetext-e1.json';
import { align, matches } from './align';

const texts = Object.values(stored as Record<string, string[]>);

describe('align', () => {
  it('maps a page that didn’t change onto itself', () => {
    const a = align(['one two', 'three'], ['one two', 'three']);
    expect(a?.toStored(2, { start: 1, end: 4 })).toEqual({ start: 1, end: 4 });
  });

  it('takes a selection to the stored words around a changed character, and back', () => {
    // A ligature the new extractor leaves as one character, and a space it drops.
    const live = ['the ﬁrst  law of heat'];
    const kept = ['the first law of heat'];
    const a = align(live, kept);
    const law = live[0]?.indexOf('law') as number;
    const back = a?.toStored(1, { start: law, end: law + 3 });
    expect(kept[0]?.slice(back?.start, back?.end)).toBe('law');
    expect(a?.toLive(1, back as { start: number; end: number })).toEqual({ start: law, end: law + 3 });
    // A selection across the changed ligature keeps the stored letters on both sides of it.
    const word = a?.toStored(1, { start: 4, end: 8 });
    expect(kept[0]?.slice(word?.start, word?.end)).toBe('first');
  });

  it('maps a passage only onto the same words: none for words only one text has, or a word changed', () => {
    const a = align(['a page of words, then NEW and the rest of it'], ['a page of words, then and the rest of it']);
    expect(a?.toStored(1, { start: 22, end: 25 })).toBeNull();
    expect(a?.toStored(1, { start: 17, end: 29 })).toBeNull(); // "then NEW and" is not the stored "then and"
    expect(a?.toStored(1, { start: 30, end: 44 })).toEqual({ start: 26, end: 40 });
    const live = ['the water was safe to drink, the report said, and the town believed it'];
    const kept = ['the water was fatal to drink, the report said, and the town believed it'];
    const b = align(live, kept);
    const at = (t: string, w: string) => ({ start: t.indexOf(w), end: t.indexOf(w) + w.length });
    expect(b?.toStored(1, at(live[0] as string, 'was safe to'))).toBeNull();
    expect(b?.toLive(1, at(kept[0] as string, 'was fatal to'))).toBeNull();
    expect(b?.toStored(1, at(live[0] as string, 'the report said'))).toEqual(at(kept[0] as string, 'the report said'));
  });

  it('keeps word breaks: a space gained or lost, or a word that grew, maps to none', () => {
    const at = (t: string, w: string) => ({ start: t.indexOf(w), end: t.indexOf(w) + w.length });
    const live = ['the plan was nowhere near done, said the long report on the matter at hand'];
    const kept = ['the plan was now here near done, said the long report on the matter at hand'];
    const a = align(live, kept);
    expect(a?.toStored(1, at(live[0] as string, 'nowhere'))).toBeNull();
    expect(a?.toLive(1, at(kept[0] as string, 'now here'))).toBeNull();
    const b = align(
      ['the water was unsafe to drink, the report said, and the town'],
      ['the water was safe to drink, the report said, and the town'],
    );
    const safe = at(['the water was safe to drink, the report said, and the town'][0] as string, 'safe');
    expect(b?.toLive(1, safe)).toBeNull(); // not the end of "unsafe"
    expect(b?.toStored(1, { start: 16, end: 20 })).toBeNull(); // "safe" inside "unsafe" is not the stored word
  });

  it('gives up on a page changed past 15%, or a different number of pages', () => {
    expect(align(['completely different words here'], ['nothing at all in common, really'])).toBeNull();
    expect(align(['a', 'b'], ['a'])).toBeNull();
  });

  it('matches every unchanged character under random edits to real page text, within the bound', () => {
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    for (const pages of texts)
      for (const t of pages.slice(0, 3).filter((p) => p.length > 0)) {
        // About 2% of characters edited: a mix of dropped, swapped and inserted ones.
        const chars = [...t];
        const kept: number[] = []; // for each live character, its stored index or -1
        const live: string[] = [];
        for (let i = 0; i < chars.length; i++) {
          const r = rand(150);
          if (r === 0) continue;
          if (r === 1) {
            live.push('~');
            kept.push(-1);
            continue;
          }
          if (r === 2) {
            live.push('^');
            kept.push(-1);
          }
          live.push(chars[i] as string);
          kept.push(i);
        }
        const out = matches(live.join(''), chars.join(''), Math.ceil(0.15 * chars.length));
        expect(out).not.toBeNull();
        // Myers finds a shortest script, so it can pair a repeated letter differently; it never pairs unequal ones.
        let same = 0;
        out?.forEach((j, i) => {
          if (j >= 0) expect(chars[j]).toBe(live[i]);
          if (j === kept[i]) same++;
        });
        expect(same / chars.length).toBeGreaterThan(0.97);
      }
  });

  it('gives up quickly on a long page changed past its edit budget', () => {
    const page = ((texts[0] as string[])[0] as string).repeat(40).slice(0, 100_000);
    const live = page.replace(/e/g, 'é'); // over 10% of the characters, past the budget of 2,000
    const t0 = performance.now();
    expect(align([live], [page])).toBeNull();
    expect(performance.now() - t0).toBeLessThan(2000);
  });

  it('aligns a 200-page document with a few changes per page quickly', () => {
    const page = (texts[0] as string[])[0] as string;
    const stored = Array.from({ length: 200 }, () => page);
    const live = stored.map((t) => `${t.slice(0, 100)}x${t.slice(101, 900)}${t.slice(905)}`);
    const t0 = performance.now();
    expect(align(live, stored)).not.toBeNull();
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});
