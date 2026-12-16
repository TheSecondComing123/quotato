import { expect, test } from 'vitest';
import type { Source } from '../model/types';
import { arrange, inlineStyles, listCopy, listGroups, listTitle } from './list';
import { createCiter } from './render';

const src = (id: string, role?: Source['role'], annotation = '') => ({ id, role, annotation }) as Source;
const entry = (id: string) => ({ id, html: `<i>${id}</i>`, text: id });

test('the title follows the style, and annotated is NHD’s', () => {
  expect([
    listTitle('mla-9', false),
    listTitle('chicago-17-notes', false),
    listTitle('apa-7', false),
    listTitle('mla-9', true),
  ]).toEqual(['Works Cited', 'Bibliography', 'References', 'Annotated Bibliography']);
});

test('split puts primary, then secondary, then any not marked, each in the style’s order; empty sections go', () => {
  const sources = [src('a', 'secondary'), src('b', 'primary', ' Used for\nthe dates. '), src('c'), src('d', 'primary')];
  const entries = ['a', 'b', 'c', 'd'].map(entry);
  const ids = (o: { annotated: boolean; split: boolean }) =>
    arrange(entries, sources, o).map((s) => [s.heading, s.entries.map((e) => e.id)]);
  expect(ids({ annotated: false, split: true })).toEqual([
    ['Primary Sources', ['b', 'd']],
    ['Secondary Sources', ['a']],
    ['Not Marked Primary or Secondary', ['c']],
  ]);
  expect(ids({ annotated: false, split: false })).toEqual([[undefined, ['a', 'b', 'c', 'd']]]);
  expect(arrange(entries.slice(0, 2), sources, { annotated: true, split: true }).map((s) => s.heading)).toEqual([
    'Primary Sources',
    'Secondary Sources',
  ]);
  const [primary] = arrange(entries, sources, { annotated: true, split: true });
  expect(primary?.entries[0]?.annotation).toBe('Used for the dates.');
  expect(arrange(entries, sources, { annotated: false, split: false })[0]?.entries[1]).not.toHaveProperty('annotation');
});

test('a paste carries inline styles, a hanging indent and the annotation escaped', () => {
  expect(inlineStyles('<i>T<span class="csl-roman">x</span></i><span class="other">y</span>')).toBe(
    '<i>T<span style="font-style:normal">x</span></i><span>y</span>',
  );
  const copy = listCopy('Annotated Bibliography', [
    { heading: 'Primary Sources', entries: [{ ...entry('a'), annotation: 'Tom & <Jerry>' }] },
  ]);
  expect(copy.html).toBe(
    '<meta charset="utf-8"><p style="text-align:center">Annotated Bibliography</p><p><b>Primary Sources</b></p>' +
      '<p style="margin:0 0 0 0.5in;text-indent:-0.5in"><i>a</i></p><p style="margin:0 0 0 0.5in">Tom &amp; &lt;Jerry&gt;</p>',
  );
  expect(copy.text).toBe('Annotated Bibliography\n\nPrimary Sources\n\na\nTom & <Jerry>');
});

test('split, each section is listed on its own, so a section never starts with the repeated author’s dash', () => {
  for (const style of ['mla-9', 'chicago-17-notes'] as const) {
    const c = createCiter(style);
    const hale = (id: string, title: string) =>
      ({
        id,
        type: 'book',
        title,
        author: [{ family: 'Hale', given: 'R.' }],
        issued: { 'date-parts': [[2001]] },
      }) as never;
    c.setItems([hale('a', 'Alpha'), hale('b', 'Beta')]);
    const groups = listGroups([src('a', 'primary'), src('b', 'secondary')], true);
    expect(groups).toEqual([['a'], ['b'], []]);
    const texts = groups.flatMap((ids) => {
      const r = c.list(ids);
      if (!r.ok) throw new Error(r.error.code);
      return r.value.map((e) => e.text);
    });
    expect(texts).toEqual(['Hale, R. Alpha. 2001.', 'Hale, R. Beta. 2001.']);
    expect(listGroups([src('a', 'primary'), src('b')], false)).toEqual([['a', 'b']]);
  }
});
