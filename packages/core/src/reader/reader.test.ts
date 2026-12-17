import { describe, expect, it } from 'vitest';
import { canonicalPage, itemAt, readingOrder, selection, toCanon, toRaw } from './canonical';
import { CLIP_SCALE, MAX_CLIP_SIDE } from './clip';
import { png } from './png.testing';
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
    const pt = (raw: number) => ({ k: itemAt(p, raw).k, raw });
    const s = selection(p, pt(40), pt(53));
    expect(s).toEqual({
      ranges: [{ start: 41, end: 52 }],
      exact: 'hello world',
      prefix: `${'x'.repeat(31)} `,
      suffix: ` \n${'y'.repeat(30)}`,
    });
    expect(selection(p, pt(52), pt(54))).toBeNull();
  });
});

describe('reader messages', () => {
  const pages = ['Hello world, this is page one.', 'Page two.'];
  const sel = {
    type: 'selection',
    page: 1,
    ranges: [{ start: 6, end: 11 }],
    exact: 'world',
    prefix: 'Hello ',
    suffix: ', this is page one.',
    rect: { x: 10, y: 20, w: 40, h: 12 },
    point: { x: 50, y: 32 },
    word: false,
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
    ['end past the page', { ...sel, ranges: [{ start: 25, end: 40 }], exact: 'one.' }],
    [
      'a range repeated',
      {
        ...sel,
        ranges: [
          { start: 6, end: 11 },
          { start: 6, end: 11 },
        ],
        exact: 'world\nworld',
      },
    ],
    [
      'ranges overlapping',
      {
        ...sel,
        ranges: [
          { start: 6, end: 11 },
          { start: 8, end: 11 },
        ],
        exact: 'world\nrld',
      },
    ],
    [
      'ranges joined other than by line ends',
      {
        ...sel,
        ranges: [
          { start: 0, end: 5 },
          { start: 6, end: 11 },
        ],
        exact: 'Hello world',
        prefix: '',
      },
    ],
  ])('rejects a forged selection: %s', (_, forged) => {
    const m = parseFromReader(forged);
    expect(m?.type === 'selection' && checkSelection(m, pages)).toBe(false);
  });

  it.each([
    ['non-integer page', { ...sel, page: 1.5 }],
    ['negative start', { ...sel, ranges: [{ start: -1, end: 11 }] }],
    ['empty range', { ...sel, ranges: [{ start: 6, end: 6 }] }],
    ['no ranges', { ...sel, ranges: [] }],
    ['quote over 5,000 characters', { ...sel, ranges: [{ start: 0, end: 5001 }], exact: 'x'.repeat(5001) }],
    ['long prefix', { ...sel, prefix: 'x'.repeat(33) }],
    ['unknown type', { type: 'eval', code: '1' }],
    ['asset name with a path', { type: 'asset-req', id: 1, kind: 'cMapUrl', filename: '../secret' }],
    ['asset of another kind', { type: 'asset-req', id: 1, kind: 'pdf', filename: 'a' }],
    ['pages that are not strings', { type: 'pages', pages: [1], missing: null }],
    ['an unknown missing part', { type: 'pages', pages: ['a'], missing: 'images' }],
    ['not an object', 'selection'],
    ['a key the app doesn’t take', { type: 'key', key: 'Tab' }],
    ['a selection with no box', { ...sel, rect: undefined }],
    ['a selection box that isn’t a number', { ...sel, rect: { x: '1', y: 0, w: 1, h: 1 } }],
    ['a selection box of negative width', { ...sel, rect: { x: 0, y: 0, w: -1, h: 1 } }],
    ['a selection point at infinity', { ...sel, point: { x: Number.POSITIVE_INFINITY, y: 0 } }],
    ['a page past the last', { type: 'view', page: 10_001 }],
    ['a highlight click with no id', { type: 'hl-click', id: '' }],
    ['a highlight click with a long id', { type: 'hl-click', id: 'x'.repeat(101) }],
    ['a password ask with no flag', { type: 'password' }],
    ['a scale of zero', { type: 'scale', scale: 0 }],
    ['an infinite scale', { type: 'scale', scale: Number.POSITIVE_INFINITY }],
    ['a notice of another kind', { type: 'notice', kind: 'other', page: 1 }],
    ['a notice with no page', { type: 'notice', kind: 'clamped' }],
  ])('rejects a malformed message: %s', (_, m) => {
    expect(parseFromReader(m)).toBeNull();
  });

  it('drops page labels that don’t fit, and keeps the page text', () => {
    const m = parseFromReader({ type: 'pages', pages: ['a', 'b'], missing: null, labels: ['x'.repeat(101), 'ii'] });
    expect(m).toEqual({ type: 'pages', pages: ['a', 'b'], missing: null, labels: null });
  });

  it('takes Enter, the pen keys and Escape from the reader, and the view, clicks and clears', () => {
    for (const key of ['Enter', '1', '2', '3', '4', '5', '6', '7', '8', 'Escape'])
      expect(parseFromReader({ type: 'key', key })).toEqual({ type: 'key', key });
    expect(parseFromReader({ type: 'key', key: '9' })).toBeNull();
    expect(parseFromReader({ type: 'view', page: 3, extra: 1 })).toEqual({ type: 'view', page: 3 });
    expect(parseFromReader({ type: 'hl-click', id: 'n1' })).toEqual({ type: 'hl-click', id: 'n1' });
    expect(parseFromReader({ type: 'selection-clear', x: 1 })).toEqual({ type: 'selection-clear' });
    const { point: _, ...keyboard } = sel;
    expect(parseFromReader(keyboard)).toEqual(keyboard);
  });

  it('takes a locked file, a damaged one and the selection notices', () => {
    expect(parseFromReader({ type: 'password', wrong: true, password: 'x' })).toEqual({
      type: 'password',
      wrong: true,
    });
    expect(parseFromReader({ type: 'unreadable', message: 'x' })).toEqual({ type: 'unreadable' });
    expect(parseFromReader({ type: 'scale', scale: 1.06 })).toEqual({ type: 'scale', scale: 1.06 });
    for (const kind of ['clamped', 'long', 'clip'])
      expect(parseFromReader({ type: 'notice', kind, page: 47 })).toEqual({ type: 'notice', kind, page: 47 });
  });
});

describe('a clip from the reader (V9)', () => {
  // A region 60 by 40 PDF units, so 120 by 80 pixels at CLIP_SCALE.
  const rect = [10, 20, 70, 60];
  const buf = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  const clipped = (over: object = {}) => ({ type: 'clipped', page: 3, rect, png: buf(png(120, 80)), ...over });

  it('accepts a PNG the size of its region at the stated resolution', () => {
    expect(CLIP_SCALE).toBe(2);
    const m = clipped();
    expect(parseFromReader(m)).toEqual(m);
    expect(parseFromReader(clipped({ png: buf(png(121, 79)) }))).not.toBeNull(); // a rounded pixel
  });

  it('refuses bytes that are not a PNG, or not bytes at all', () => {
    expect(
      parseFromReader(clipped({ png: buf(new TextEncoder().encode('<svg onload=alert(1)>'.repeat(5))) })),
    ).toBeNull();
    expect(parseFromReader(clipped({ png: png(120, 80) }))).toBeNull(); // a view, not the transferred buffer
    expect(parseFromReader(clipped({ png: 'iVBORw0KGgo=' }))).toBeNull();
    expect(parseFromReader(clipped({ png: undefined }))).toBeNull();
  });

  it('refuses a picture whose size isn’t its region’s, or past the caps', () => {
    expect(parseFromReader(clipped({ png: buf(png(123, 80)) }))).toBeNull();
    expect(parseFromReader(clipped({ png: buf(png(120, 83)) }))).toBeNull();
    const wide = { rect: [0, 0, MAX_CLIP_SIDE / CLIP_SCALE + 1, 10] };
    expect(parseFromReader(clipped({ ...wide, png: buf(png(MAX_CLIP_SIDE + 2, 20)) }))).toBeNull();
    const edge = { rect: [0, 0, MAX_CLIP_SIDE / CLIP_SCALE, 10] };
    expect(parseFromReader(clipped({ ...edge, png: buf(png(MAX_CLIP_SIDE, 20)) }))).not.toBeNull();
  });

  it('refuses a rectangle that is backwards, empty, short, off the page’s top left or not numbers', () => {
    for (const bad of [
      [70, 20, 10, 60],
      [10, 60, 70, 20],
      [10, 20, 10, 60],
      [10, 20, 70],
      [-1, 20, 69, 60],
      [10, 20, 70, Number.NaN],
      ['10', 20, 70, 60],
    ])
      expect(parseFromReader(clipped({ rect: bad }))).toBeNull();
  });

  it('refuses a page that isn’t a whole number from 1', () => {
    for (const page of [0, 1.5, '3', -1, 10_001]) expect(parseFromReader(clipped({ page }))).toBeNull();
  });
});

describe('two columns (VD8)', () => {
  // Content order interleaves the columns line by line: L1 R1 L2 R2 L3 R3, each line its own item.
  const line = (str: string, x: number, y: number) => ({
    str,
    hasEOL: true,
    transform: [10, 0, 0, 10, x, y],
    width: 200,
  });
  const L = ['The left column', 'reads first and', 'ends here.'];
  const R = ['The right one', 'follows it and', 'ends the page.'];
  const items = L.flatMap((l, i) => [line(l, 50, 700 - 12 * i), line(R[i] as string, 300, 700 - 12 * i)]);
  const p = canonicalPage(items);
  if (!p) throw new Error('no map');
  const order = readingOrder(items);

  it('reads the left column before the right one', () => {
    expect(order).toEqual([0, 2, 4, 1, 3, 5]);
  });

  it('keeps content order when there is one column', () => {
    const one = [0, 1, 2, 3, 4, 5, 6].map((i) => line(`line ${i}`, 50, 700 - 12 * i));
    expect(readingOrder(one)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('puts a full-width line between the bands above and below it', () => {
    const wide = { str: 'A title across both', hasEOL: true, transform: [10, 0, 0, 10, 50, 730], width: 450 };
    const foot = { str: 'A footnote across both', hasEOL: true, transform: [10, 0, 0, 10, 50, 600], width: 450 };
    const cols = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [
      line(`left ${i}`, 50, 700 - 12 * i),
      line(`right ${i}`, 300, 700 - 12 * i),
    ]);
    const left = cols.map((_, i) => i).filter((i) => i % 2 === 0);
    const right = cols.map((_, i) => i).filter((i) => i % 2 === 1);
    expect(readingOrder([...cols, wide, foot])).toEqual([16, ...left, ...right, 17]);
  });

  it('a drag across the column break takes the passage in reading order, either way round', () => {
    const at = (k: number, off: number) => ({ k, raw: (p.base[k] as number) + off });
    // From "first" in L2 to "follows" in R2: L2 (from "first"), L3, R1, R2 (to "follows").
    const s = selection(p, at(2, 'reads '.length), at(3, 'follows'.length), order);
    expect(s?.exact).toBe('first and\nends here.\nThe right one\nfollows');
    expect(selection(p, at(3, 'follows'.length), at(2, 'reads '.length), order)).toEqual(s);
    expect(s?.ranges.map((r) => p.text.slice(r.start, r.end))).toEqual([
      'first and',
      'ends here.',
      'The right one',
      'follows',
    ]);
    // An end at an item's very end, where the next item starts: no line end between, as PDF.js gives
    // interleaved columns. It stays in its own item.
    const flush = items.map((it) => ({ ...it, hasEOL: false }));
    const q = canonicalPage(flush);
    if (!q) throw new Error('no map');
    const end = { k: 1, raw: (q.base[1] as number) + 'The right one'.length };
    expect(q.base[2]).toBe(end.raw); // R1's end is L2's start
    expect(selection(q, { k: 4, raw: q.base[4] as number }, end, readingOrder(flush))?.exact).toBe(
      'ends here.\nThe right one',
    );
    // Content order drops the left column's last line and the right column's first.
    expect(selection(p, at(2, 'reads '.length), at(3, 'follows'.length))?.exact).toBe('first and\nfollows');
  });
});
