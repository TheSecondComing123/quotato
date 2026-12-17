import { readFileSync } from 'node:fs';
import stylelint from 'stylelint';
import { describe, expect, it } from 'vitest';
import config from '../../../../../stylelint.config.mjs';
import tokens from './tokens.json';

type Theme = 'light' | 'dark' | 'contrast';
const THEMES: Theme[] = ['light', 'dark', 'contrast'];
const colour = (name: string, theme: Theme): string => {
  const t = tokens.color.tokens.find((c) => c.name === name);
  if (!t) throw new Error(`no colour token ${name}`);
  const v = t.value[theme];
  return v.startsWith('{') ? colour(v.slice(1, -1), theme) : v;
};

// WCAG 2.x contrast ratio.
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

const SLOTS = [1, 2, 3, 4, 5, 6, 7, 8];
const INKS = SLOTS.map((n) => `q${n}-ink`);
const TINTS = [...SLOTS.map((n) => `q${n}`), 'unsorted'];

// The pairs in ui-plan.md, Highlighter palette, and the design system's Other checks.
describe('token contrast', () => {
  it.each(INKS)('light: %s clears 4.5 on surface and bg, and 3 on its own tint', (ink) => {
    expect(contrast(colour(ink, 'light'), colour('surface', 'light'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colour(ink, 'light'), colour('bg', 'light'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colour(ink, 'light'), colour(ink.replace('-ink', ''), 'light'))).toBeGreaterThanOrEqual(3);
  });
  it.each(INKS)('dark: %s clears 8.5 on surface; contrast theme: 6', (ink) => {
    expect(contrast(colour(ink, 'dark'), colour('surface', 'dark'))).toBeGreaterThanOrEqual(8.5);
    expect(contrast(colour(ink, 'contrast'), colour('surface', 'contrast'))).toBeGreaterThanOrEqual(6);
  });
  // Unsorted and question slots 4 to 8 draw their outlines and underlines in it: a graphic, so 3.
  it.each(THEMES)('%s: the neutral ink clears 3 on its tint, surface and bg', (theme) => {
    for (const ground of ['unsorted', 'surface', 'bg'])
      expect(contrast(colour('unsorted-ink', theme), colour(ground, theme)), ground).toBeGreaterThanOrEqual(3);
  });
  it.each(THEMES)('%s: text on every tint clears 4.5 (9.8 in dark)', (theme) => {
    for (const tint of TINTS) {
      const ratio = contrast(colour('on-highlight', theme), colour(tint, theme));
      expect(ratio, tint).toBeGreaterThanOrEqual(theme === 'dark' ? 9.8 : 4.5);
    }
  });
  it.each(THEMES)('%s: every text colour clears 4.5 on surface and bg; controls clear 3', (theme) => {
    for (const text of ['ink-1', 'ink-2', 'ink-3', 'finding', 'verified', 'caution', 'danger'])
      for (const ground of ['surface', 'bg'])
        expect(contrast(colour(text, theme), colour(ground, theme)), `${text} on ${ground}`).toBeGreaterThanOrEqual(
          4.5,
        );
    expect(contrast(colour('finding', theme), colour('finding-bg', theme))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colour('on-primary', theme), colour('primary', theme))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colour('border-control', theme), colour('field', theme))).toBeGreaterThanOrEqual(3);
  });
  it('a live selection is darker than a saved unsorted highlight', () => {
    for (const theme of THEMES)
      expect(luminance(colour('selection', theme))).not.toBe(luminance(colour('unsorted', theme)));
    expect(luminance(colour('selection', 'light'))).toBeLessThan(luminance(colour('unsorted', 'light')));
  });
});

// Concentric corners: a control inset 4px in a radius-md surface rounds at the outer radius minus the inset.
describe('radius', () => {
  const px = (name: string, css = tokensCss) => Number(new RegExp(`--${name}: (\\d+)px`).exec(css)?.[1]);
  const tokensCss = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');
  const squircle = /@supports \(corner-shape: squircle\) \{\s*:root \{([^}]*)\}/.exec(
    readFileSync(new URL('./bundle.css', import.meta.url), 'utf8'),
  )?.[1] as string;
  it('radius-md-inner is radius-md minus 4px, with and without squircle corners', () => {
    expect(px('radius-md-inner')).toBe(px('radius-md') - 4);
    expect(px('radius-md-inner', squircle)).toBe(px('radius-md', squircle) - 4);
  });
});

// Shows the gate fails: each sample breaks one rule.
describe('style gate', () => {
  const lint = async (code: string) => {
    const { results } = await stylelint.lint({ code, codeFilename: 'x.css', config });
    return (results[0]?.warnings ?? []).map((w) => w.rule);
  };
  it.each([
    ['a { color: #fff; }', 'color-no-hex'],
    ['a { color: red; }', 'color-named'],
    ['a { outline: 1px solid Canvasy; }', 'declaration-property-value-allowed-list'],
    ['a { font: 600 14px/20px sans-serif; }', 'declaration-property-value-allowed-list'],
    ['a { border-radius: 8px; }', 'declaration-property-value-allowed-list'],
    ['a { color: rgb(0 0 0 / var(--alpha)); }', 'declaration-property-value-allowed-list'],
    ['a { border-inline-color: rgb(0 0 0); }', 'declaration-property-value-allowed-list'],
    ['a { border-block-end: 1px solid rgb(0 0 0); }', 'declaration-property-value-allowed-list'],
    ['a { box-shadow: 0 0 4px rgb(0 0 0); }', 'declaration-property-value-allowed-list'],
    ['a { animation: spin 200ms linear; }', 'declaration-property-value-allowed-list'],
    ['a { animation: spin var(--dur-menu) var(--ease-out) 200ms; }', 'declaration-property-value-allowed-list'],
    ['a { background-image: linear-gradient(rgb(0 0 0), white); }', 'declaration-property-value-allowed-list'],
    ['a { text-shadow: 0 1px 0 rgb(0 0 0); }', 'declaration-property-value-allowed-list'],
    ['a { padding: 10px; }', 'declaration-property-value-allowed-list'],
    ['a { transition: opacity 200ms ease; }', 'declaration-property-value-allowed-list'],
    ['a { transition: all var(--dur-hover) var(--ease-hover); }', 'declaration-property-value-disallowed-list'],
    ['a { font-size: 14px; }', 'declaration-property-value-disallowed-list'],
    ['/* stylelint-disable-next-line color-no-hex */\na { color: #fff; }', '--report-descriptionless-disables'],
  ])('%s fails %s', async (code, rule) => {
    expect(await lint(code)).toContain(rule);
  });
  it('accepts tokens, the grid and a disable with a reason', async () => {
    expect(
      await lint(`a {
  font: var(--text-body); color: var(--ink-1); padding: var(--space-2) 6px; gap: 2px;
  margin-inline-start: calc(-1 * var(--space-3)); border-radius: var(--radius-sm);
  transition: opacity var(--dur-menu) var(--ease-out), transform var(--dur-menu) var(--ease-out);
  border-top: 1px solid var(--separator); outline: 2px solid var(--focus);
  @media (forced-colors: active) { outline: 1px solid CanvasText; background: Mark; box-shadow: inset 0 -2px 0 MarkText; }
  box-shadow: inset 0 0 0 1px var(--border-control), var(--ring);
}
/* stylelint-disable-next-line -- raw: a print sample */
b { color: #1a1a1a; }`),
    ).toEqual([]);
  });
});
