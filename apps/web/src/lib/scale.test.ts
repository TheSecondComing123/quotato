import { describe, expect, it } from 'vitest';
import { attention, FOLD, fold, named, tierOf } from './scale.ts';

describe('tiers', () => {
  it.each([
    [0, 'tiny'],
    [12, 'tiny'],
    [13, 'mid'],
    [60, 'mid'],
    [61, 'large'],
    [500, 'large'],
  ] as const)('%i items is %s', (n, tier) => expect(tierOf(n)).toBe(tier));
});

describe('fold', () => {
  it('shows everything up to FOLD with a little slack', () => {
    expect(fold(0)).toEqual({ shown: 0, left: 0 });
    expect(fold(FOLD + 5)).toEqual({ shown: FOLD + 5, left: 0 });
  });
  it('never leaves a tiny "Show 2 more"', () => {
    for (let n = FOLD + 6; n < 200; n++) expect(fold(n).left === 0 || fold(n).left > 5).toBe(true);
  });
  it('grows by FOLD each time it is opened, and stops at the total', () => {
    expect(fold(80)).toEqual({ shown: FOLD, left: 80 - FOLD });
    expect(fold(80, 1)).toEqual({ shown: 2 * FOLD, left: 80 - 2 * FOLD });
    expect(fold(80, 9)).toEqual({ shown: 80, left: 0 });
  });
});

describe('named', () => {
  const parts = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((key, i) => ({ key, label: key, count: i === 3 ? 0 : 10 - i }));
  it('drops zeros and keeps the given order', () => {
    const r = named(parts, 10);
    expect(r.named.map((p) => p.key)).toEqual(['a', 'b', 'c', 'e', 'f', 'g']);
    expect(r.more).toBe(0);
  });
  it('keeps the largest few, in the given order, and counts the rest', () => {
    const r = named(parts, 4);
    expect(r.named.map((p) => p.key)).toEqual(['a', 'b', 'c', 'e']);
    expect(r.more).toBe(2);
  });
});

describe('attention', () => {
  const items = [0, 4, 0, 9, 2, 1].map((count, i) => ({ id: i, count }));
  it('never shows a zero', () => expect(attention(items, 'tiny').map((i) => i.id)).toEqual([1, 3, 4, 5]));
  it('names the first three in a large collection', () =>
    expect(attention(items, 'large').map((i) => i.id)).toEqual([1, 3, 4]));
});
