import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { hostileString } from './hostile';
import { escapeText, sanitize, unescapeText } from './sanitize';

// A property test of a thousand runs takes a second or two alone; the default 5 s is too tight on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

// R4: whatever goes in, only citeproc's tags come out, balanced, with every other character escaped.
const ALLOWED_TAG =
  /<(?:\/?(?:i|b|sup|sub)|\/span|span class="nocase"|span class="nodecor"|span style="font-variant:small-caps;")>/g;
const NAME = /<\/?(i|b|sup|sub|span)\b/;

function balanced(s: string) {
  const stack: string[] = [];
  for (const tag of s.match(ALLOWED_TAG) ?? []) {
    const name = NAME.exec(tag)?.[1] as string;
    if (!tag.startsWith('</')) stack.push(name);
    else if (stack.pop() !== name) return false;
  }
  return stack.length === 0;
}

describe('sanitize, hostile input', () => {
  it('never throws, and leaves only citeproc tags and the three escapes', () => {
    fc.assert(
      fc.property(hostileString, (s) => {
        const out = sanitize(s);
        const bare = out.replace(ALLOWED_TAG, '').replace(/&(?:amp|lt|gt);/g, '');
        expect(bare).not.toMatch(/[<>&]/);
        expect(balanced(out)).toBe(true);
      }),
      { numRuns: 1500 },
    );
  });

  it('is idempotent', () => {
    fc.assert(
      fc.property(hostileString, (s) => {
        const once = sanitize(s);
        expect(sanitize(once)).toBe(once);
      }),
      { numRuns: 1500 },
    );
  });

  it('keeps text that is already escaped, however it looks', () => {
    fc.assert(
      fc.property(fc.oneof(hostileString, fc.string({ unit: 'binary' })), (t) => {
        expect(sanitize(escapeText(t))).toBe(escapeText(t));
        expect(unescapeText(sanitize(escapeText(t)))).toBe(t);
      }),
      { numRuns: 1000 },
    );
  });

  it('keeps plain text with no angle brackets or ampersands as it is', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (t) => {
        const plain = t.replace(/[<>&]/g, '');
        expect(sanitize(plain)).toBe(plain);
      }),
      { numRuns: 500 },
    );
  });

  // citeproc's own markup, nested and mixed with text, survives byte for byte.
  type Tree = { open: string; close: string; inner: Tree[] } | string;
  const tree = fc.letrec<{ node: Tree }>((tie) => ({
    node: fc.oneof(
      { depthSize: 'small' },
      hostileString.map(escapeText),
      fc
        .record({
          tag: fc.constantFrom(
            ['<i>', '</i>'],
            ['<b>', '</b>'],
            ['<sup>', '</sup>'],
            ['<sub>', '</sub>'],
            ['<span class="nocase">', '</span>'],
            ['<span class="nodecor">', '</span>'],
            ['<span style="font-variant:small-caps;">', '</span>'],
          ),
          inner: fc.array(tie('node'), { maxLength: 4 }),
        })
        .map(({ tag, inner }): Tree => ({ open: tag[0] as string, close: tag[1] as string, inner })),
    ),
  })).node;
  const write = (t: Tree): string => (typeof t === 'string' ? t : `${t.open}${t.inner.map(write).join('')}${t.close}`);

  it('keeps citeproc markup in any nesting and next to any text', () => {
    fc.assert(
      fc.property(fc.array(tree, { maxLength: 6 }), (nodes) => {
        const s = nodes.map(write).join('');
        expect(sanitize(s)).toBe(s);
      }),
      { numRuns: 1000 },
    );
  });
});

// One hostile construct repeated to 300,000 characters, with an optional tail: each must finish without a
// stack overflow, in linear time. Linear takes a few ms here; the limit is wide for a machine under load.
const REPEATED: [piece: string, tail?: string][] = [
  ['<', '>'],
  ['<'],
  ['<a'],
  ['<i', '>'],
  ['<>'],
  ['<math>'],
  ['<mml:math>'],
  ['<math>', '</math>'],
  ['<i>'],
  ['</i>'],
  ['<b><i>'],
  ['<span class="nocase">'],
  ['&'],
  ['&#'],
  ['&#x'],
  ['&amp;'],
  ['<script>'],
  ['<!--', '-->'],
];

describe('sanitize, large input', () => {
  it.each(REPEATED)('%s repeated', (piece, tail = '') => {
    const input = piece.repeat(Math.ceil(300_000 / piece.length)) + tail;
    const start = performance.now();
    const out = sanitize(input);
    expect(performance.now() - start).toBeLessThan(6000);
    expect(sanitize(out)).toBe(out);
  });
});
