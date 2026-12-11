import { describe, expect, it } from 'vitest';
import { canonicalPage, itemAt, selection, toCanon, toRaw } from './canonical';
import { checkSelection, parseFromReader } from './protocol';

describe('extractor v1b', () => {
  it('keeps the line break of an empty EOL item and skips marked content', () => {
    const p = canonicalPage([{ str: 'Amelia' }, { str: '', hasEOL: true }, {}, { str: 'Sparavigna', hasEOL: true }]);
    expect(p?.text).toBe('Amelia\nSparavigna\n');
    expect(p?.base).toEqual([0, 6, 7]);
  });

  it('maps across NFKC length changes: a ligature and a superscript', () => {
    const p = canonicalPage([{ str: 'the ﬁrst ³⁹K gas' }]);
    if (!p) throw new Error('no map');
    expect(p.text).toBe('the first 39K gas');
    // "ﬁrst" in raw is offsets 4..8 ("ﬁ" is one code unit); in canonical 4..9.
    expect(toCanon(p, 4, 'start')).toBe(4);
    expect(toCanon(p, 8, 'end')).toBe(9);
    expect(toRaw(p, 9, 'end')).toBe(8);
    // An offset inside the expansion snaps outward.
    expect(toRaw(p, 5, 'start')).toBe(4);
    expect(toRaw(p, 5, 'end')).toBe(5);
  });

  it('keeps combining marks with their base character', () => {
    const p = canonicalPage([{ str: 'Jiˇrí' }]);
    expect(p?.text).toBe('Jiˇrí');
    const decomposed = canonicalPage([{ str: 'Uekötter' }]);
    if (!decomposed) throw new Error('no map');
    expect(decomposed.text).toBe('Uekötter');
    expect(toCanon(decomposed, 4, 'end')).toBe(4); // after "o" + U+0308 snaps past the mark
    expect(toCanon(decomposed, 5, 'end')).toBe(4);
  });

  it('finds the item an offset falls in', () => {
    const p = canonicalPage([{ str: 'ab', hasEOL: true }, { str: '' }, { str: 'cd' }]);
    if (!p) throw new Error('no map');
    expect(itemAt(p, 0)).toEqual({ k: 0, offset: 0 });
    expect(itemAt(p, 2)).toEqual({ k: 0, offset: 2 });
    expect(itemAt(p, 3)).toEqual({ k: 2, offset: 0 }); // empty item 1 shares offset 3 with item 2
    expect(itemAt(p, 4)).toEqual({ k: 2, offset: 1 });
  });

  it('trims whitespace from a selection and gives 32 characters of context', () => {
    const p = canonicalPage([{ str: `${'x'.repeat(40)} hello world `, hasEOL: true }, { str: 'y'.repeat(40) }]);
    if (!p) throw new Error('no map');
    const s = selection(p, 40, 53);
    expect(s).toEqual({
      start: 41,
      end: 52,
      exact: 'hello world',
      prefix: `${'x'.repeat(31)} `,
      suffix: ` \n${'y'.repeat(30)}`,
    });
    expect(selection(p, 52, 54)).toBeNull();
  });
});

describe('reader messages', () => {
  const pages = ['Hello world, this is page one.', 'Page two.'];
  const sel = {
    type: 'selection',
    page: 1,
    start: 6,
    end: 11,
    exact: 'world',
    prefix: 'Hello ',
    suffix: ', this is page one.',
  };

  it('accepts a selection that matches the stored text', () => {
    const m = parseFromReader(sel);
    expect(m).toEqual(sel);
    expect(m?.type === 'selection' && checkSelection(m, pages)).toBe(true);
  });

  it.each([
    ['quote differs from the text', { ...sel, exact: 'World' }],
    ['context differs', { ...sel, prefix: 'Hi ' }],
    ['page out of range', { ...sel, page: 3 }],
    ['end past the page', { ...sel, start: 25, end: 40, exact: 'one.' }],
  ])('rejects a forged selection: %s', (_, forged) => {
    const m = parseFromReader(forged);
    expect(m?.type === 'selection' && checkSelection(m, pages)).toBe(false);
  });

  it.each([
    ['non-integer page', { ...sel, page: 1.5 }],
    ['negative start', { ...sel, start: -1 }],
    ['empty range', { ...sel, end: 6 }],
    ['quote over 5,000 characters', { ...sel, start: 0, end: 5001, exact: 'x'.repeat(5001) }],
    ['long prefix', { ...sel, prefix: 'x'.repeat(33) }],
    ['unknown type', { type: 'eval', code: '1' }],
    ['asset name with a path', { type: 'asset-req', id: 1, kind: 'cMapUrl', filename: '../secret' }],
    ['asset of another kind', { type: 'asset-req', id: 1, kind: 'pdf', filename: 'a' }],
    ['pages that are not strings', { type: 'pages', pages: [1], complete: true }],
    ['not an object', 'selection'],
    ['a key the app doesn’t take', { type: 'key', key: 'Tab' }],
  ])('rejects a malformed message: %s', (_, m) => {
    expect(parseFromReader(m)).toBeNull();
  });

  it('takes Enter from the reader', () => {
    expect(parseFromReader({ type: 'key', key: 'Enter' })).toEqual({ type: 'key', key: 'Enter' });
  });
});
