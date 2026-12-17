import type { Source } from '@quotato/core/model/types';
import { expect, test } from 'vitest';
import { details, heading, infoOf, needOf, plain, who, words } from './sourceRow.ts';

const source = (csl: Record<string, unknown>, rest: Partial<Source> = {}) =>
  ({
    id: 's1',
    csl: { id: 's1', type: 'book', ...csl },
    blobs: {},
    createdAt: '2026-01-01T00:00:00Z',
    ...rest,
  }) as unknown as Source;

test('a stored string reads as plain words: tags dropped, escapes undone', () => {
  expect(plain('<i>Souls</i> of Black <span class="nocase">Folk</span> &amp; more &lt;b&gt;')).toBe(
    'Souls of Black Folk & more <b>',
  );
});

test('a name that carries a tag reads in full, given name first', () => {
  const s = source({
    title: '<i>Hale</i> papers',
    author: [{ given: 'Ann', family: '<span class="nocase">Lee</span>' }],
  });
  expect(who(s)).toBe('Ann Lee');
  expect(heading(s)).toBe('Hale papers');
});

test('a byline names one author, two, or the first and a count; a paper stands in for none', () => {
  const p = (family: string) => ({ given: 'A', family });
  expect(who(source({ author: [p('Hale')] }))).toBe('A Hale');
  expect(who(source({ author: [p('Hale'), p('Okafor')] }))).toBe('A Hale and A Okafor');
  expect(who(source({ author: [p('Hale'), p('Okafor'), p('Brandt')] }))).toBe('A Hale and 2 others');
  expect(who(source({ 'container-title': 'Atlanta Constitution' }))).toBe('Atlanta Constitution');
  expect(who(source({ author: [{ family: '山田', given: '太郎' }] }))).toBe('山田 太郎');
  expect(
    who(source({ author: [{ given: 'Vincent', 'non-dropping-particle': 'van', family: 'Gogh', suffix: 'Jr.' }] })),
  ).toBe('Vincent van Gogh Jr.');
});

test('a group header already says kind or role, so the byline leaves it out', () => {
  const s = source({ issued: { 'date-parts': [[1903]] } }, { role: 'primary' });
  expect(details(s)).toBe('1903, Book, Primary');
  expect(details(s, 'kind')).toBe('1903, Primary');
  expect(details(s, 'role')).toBe('1903, Book');
});

test('a source needs a fix first, then a file, then notes, else it is ready', () => {
  const bare = source({});
  const filed = source({}, { blobs: { a: { sha256: 'a', mime: 'application/pdf', bytes: 1, name: 'a.pdf' } } });
  expect(needOf(bare, 0, false)).toBe('file');
  expect(needOf(filed, 0, false)).toBe('notes');
  expect(needOf(bare, 3, false)).toBe('ready');
  expect(needOf(bare, 3, true)).toBe('fix');
  expect(needOf(source({}, { lookup: 'failed' }), 0, false)).toBe('fix');
});

test('search finds a name without its accents, by title, author or year', () => {
  const i = infoOf(
    source({
      title: 'Café culture',
      author: [{ given: 'Étienne', family: 'Moreau' }],
      issued: { 'date-parts': [[1999]] },
    }),
    0,
    [],
    false,
  );
  for (const q of ['etienne', 'CAFE', 'moreau 1999']) expect(words(q).every((t) => i.text.includes(t))).toBe(true);
  expect(words('hale').every((t) => i.text.includes(t))).toBe(false);
});
