import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { uuidv7 } from './id';
import { placeAt, validKey } from './order';

const sorted = (keys: string[]) => [...keys].sort();

describe('placeAt', () => {
  it('puts a key at every index of a keyed list', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 12 }), fc.nat(), (n, at) => {
        let keys: string[] = [];
        for (let i = 0; i < n; i++) keys = sorted([...keys, placeAt(keys, keys.length).key]);
        const index = at % (n + 1);
        const { key, rekeyed } = placeAt(keys, index);
        expect(rekeyed).toEqual([]);
        expect(sorted([...keys, key]).indexOf(key)).toBe(index);
      }),
    );
  });

  it('keys the keyless records before the index, in their order', () => {
    const ids = [uuidv7(), uuidv7(), uuidv7()];
    const { key, rekeyed } = placeAt(ids, 1);
    expect(rekeyed).toHaveLength(3);
    expect(sorted([...rekeyed, key])).toEqual([rekeyed[0], key, rekeyed[1], rekeyed[2]]);
    expect(placeAt(ids, 3).rekeyed).toEqual([]); // after them all: they keep reading their ids
    expect(placeAt(ids, 3).key > (ids[2] as string)).toBe(true);
  });

  it('an index past the end is the end, whichever way the jitter goes', () => {
    for (const r of [0, 0.99]) expect(placeAt(['a0', 'a1'], 99, () => r).key > 'a1').toBe(true);
  });

  it('reads only keys it made, or none', () => {
    expect(['a0', 'a0V', 'Zz', uuidv7(), ''].every(validKey)).toBe(true);
    expect(['zz', 'a00', 'a', 'A00000000000000000000000000'].some(validKey)).toBe(false);
  });

  it('passes over a neighbour equal to the one before it', () => {
    const { key } = placeAt(['a0', 'a0', 'a1'], 1);
    expect(key > 'a0' && key < 'a1').toBe(true);
  });

  it('two devices placing into one gap rarely make the same key', () => {
    const keys = Array.from({ length: 2000 }, () => placeAt(['a0', 'a1'], 1).key);
    const same = keys.filter((k, i) => i % 2 && k === keys[i - 1]).length;
    expect(same).toBeLessThan(150); // 1 in 16 of 1,000 pairs expected
  });
});
