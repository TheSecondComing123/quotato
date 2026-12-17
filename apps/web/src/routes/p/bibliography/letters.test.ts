import { describe, expect, it } from 'vitest';
import { letterOf, runsOf } from './letters.ts';

describe('letterOf', () => {
  it('is the first letter printed, capitalised', () => {
    expect(letterOf('Hale, Lena. The Salt Box.')).toBe('H');
    expect(letterOf('du Bois, W. E. B.')).toBe('D');
  });
  it('sees past a quote mark and an accent', () => {
    expect(letterOf('“Goiter and the State.” Journal')).toBe('G');
    expect(letterOf('Édouard, Marie.')).toBe('E');
  });
  it('files a title past its article, only when the title stands for the author', () => {
    expect(letterOf('“The Long Argument.” Chicago Defender', true)).toBe('L');
    expect(letterOf('The Hale Commission. Report.', false)).toBe('T');
  });
  it('keeps digits and symbols together under a hash', () => {
    expect(letterOf('1619 Project.')).toBe('#');
    expect(letterOf('')).toBe('#');
  });
  it('keeps Cyrillic and CJK letters as themselves', () => {
    expect(letterOf('бердяев, Н.')).toBe('Б');
    expect(letterOf('王, 小明.')).toBe('王');
  });
});

describe('runsOf', () => {
  const l = (s: string) => s[0] as string;
  it('groups neighbours and keeps the order', () => {
    const runs = runsOf(['ant', 'ape', 'bee', 'cat', 'cow'], l);
    expect(runs.map((r) => [r.letter, r.rows])).toEqual([
      ['a', ['ant', 'ape']],
      ['b', ['bee']],
      ['c', ['cat', 'cow']],
    ]);
  });
  it('gives a letter that returns a key of its own', () => {
    const runs = runsOf(['ant', 'bee', 'ape'], l, 'x|');
    expect(runs.map((r) => r.key)).toEqual(['x|a', 'x|b', 'x|a-1']);
  });
});
