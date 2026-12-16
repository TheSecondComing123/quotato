import { describe, expect, it } from 'vitest';
import { MAX_CLIP_BYTES, MAX_CLIP_SIDE, pngSize } from './clip';
import { png } from './png.testing';

describe('a clip PNG', () => {
  it('gives the size of a PNG with its signature, IHDR and IEND', () => {
    expect(pngSize(png(120, 80))).toEqual({ width: 120, height: 80 });
    expect(pngSize(png(MAX_CLIP_SIDE, 1))).toEqual({ width: MAX_CLIP_SIDE, height: 1 });
  });

  it('refuses a missing signature, a missing IHDR, a cut-off end and text in its place', () => {
    const good = png(10, 10);
    expect(pngSize(good.slice(1))).toBeNull();
    expect(pngSize(Uint8Array.from(good, (b, i) => (i === 0 ? 0x88 : b)))).toBeNull();
    expect(pngSize(Uint8Array.from(good, (b, i) => (i === 12 ? 0x49 + 1 : b)))).toBeNull(); // not IHDR
    expect(pngSize(Uint8Array.from(good, (b, i) => (i === 11 ? 12 : b)))).toBeNull(); // IHDR of the wrong length
    expect(pngSize(good.slice(0, -1))).toBeNull();
    expect(
      pngSize(new TextEncoder().encode('%PDF-1.7 a small file that is long enough to pass the length check\n%%EOF')),
    ).toBeNull();
    expect(pngSize(new Uint8Array())).toBeNull();
  });

  it('refuses a side of 0 or past the cap, at either edge', () => {
    expect(pngSize(png(0, 10))).toBeNull();
    expect(pngSize(png(10, 0))).toBeNull();
    expect(pngSize(png(MAX_CLIP_SIDE + 1, 10))).toBeNull();
    expect(pngSize(png(10, MAX_CLIP_SIDE + 1))).toBeNull();
    expect(pngSize(png(2 ** 32 - 1, 10))).toBeNull();
  });

  it('holds the byte cap exactly', () => {
    const body = png(10, 10).length;
    expect(pngSize(png(10, 10, MAX_CLIP_BYTES - body))).toEqual({ width: 10, height: 10 });
    expect(pngSize(png(10, 10, MAX_CLIP_BYTES - body + 1))).toBeNull();
  });

  it('reads a view onto a larger buffer', () => {
    const inner = png(33, 44);
    const buf = new Uint8Array(inner.length + 20);
    buf.set(inner, 7);
    expect(pngSize(buf.subarray(7, 7 + inner.length))).toEqual({ width: 33, height: 44 });
  });
});
