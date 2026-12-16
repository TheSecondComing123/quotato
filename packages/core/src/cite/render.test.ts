import { expect, test } from 'vitest';
import { createCiter } from './render';

const book = (id: string, title: string, year: number) => ({
  id,
  type: 'book',
  author: [{ family: 'Grossman', given: 'James R.' }],
  title,
  publisher: 'Berkley',
  issued: { 'date-parts': [[year]] },
});

test('style spans become csl-* classes; italics stay <i>', () => {
  const mla = createCiter('mla-9');
  mla.setItems([book('a', 'The <i>Titanic</i> Story', 1990)]);
  expect(mla.render('a', 'entry')).toEqual({
    ok: true,
    value: {
      html: 'Grossman, James R. <i>The <span class="csl-roman">Titanic</span> Story</i>. Berkley, 1990.',
      text: 'Grossman, James R. The Titanic Story. Berkley, 1990.',
    },
  });
});

test('every project item is loaded, so citations disambiguate', () => {
  const mla = createCiter('mla-9');
  mla.setItems([book('a', 'Land of Hope', 1989)]);
  expect(mla.render('a', 'intext', { label: 'page', value: '9' })).toMatchObject({ value: { text: '(Grossman 9)' } });
  mla.setItems([book('a', 'Land of Hope', 1989), book('b', 'A Chance to Make Good', 1997)]);
  expect(mla.render('a', 'intext', { label: 'page', value: '9' })).toMatchObject({
    value: { text: '(Grossman, Land of Hope 9)' },
  });
});

test('Chicago short notes are subsequent, never ibid', () => {
  const chi = createCiter('chicago-17-notes');
  chi.setItems([book('a', 'Land of Hope', 1989)]);
  expect(chi.render('a', 'noteShort', { label: 'page', value: '9' })).toMatchObject({
    value: { text: 'Grossman, Land of Hope, 9.' },
  });
});

test('an unknown item is an error, not a throw', () => {
  expect(createCiter('mla-9').render('nope', 'entry')).toEqual({ ok: false, error: { code: 'C001', detail: 'nope' } });
});

test('an edited item renders its new fields in every mode', () => {
  const citer = createCiter('chicago-17-notes');
  const item = { id: 'a', type: 'book', author: [{ family: 'Old' }], title: 'Old', issued: { 'date-parts': [[2000]] } };
  citer.setItems([item]);
  citer.render('a', 'bibliography');
  citer.render('a', 'noteFull');
  citer.setItems([{ ...item, author: [{ family: 'New' }], title: 'New' }]);
  for (const mode of ['bibliography', 'noteFull', 'noteShort'] as const) {
    const r = citer.render('a', mode);
    expect(r.ok && r.value.text, mode).toMatch(/^New\b.*\bNew\b/);
  }
});

test('a list is the entries render gives, in the style’s order', () => {
  const items = [
    { ...book('z', 'Land of Hope', 1989), publisher: 'University of Chicago Press' },
    {
      id: 'a',
      type: 'book',
      author: [{ family: 'Abbott', given: 'Edith' }],
      title: 'Women in Industry',
      issued: { 'date-parts': [[1910]] },
    },
  ];
  for (const [style, mode] of [
    ['mla-9', 'entry'],
    ['chicago-17-notes', 'bibliography'],
  ] as const) {
    const c = createCiter(style);
    c.setItems(items);
    const list = c.list(['z', 'a']);
    if (!list.ok) throw new Error(list.error.code);
    expect(list.value.map((e) => e.id)).toEqual(['a', 'z']);
    for (const e of list.value)
      expect(c.render(e.id, mode)).toEqual({ ok: true, value: { html: e.html, text: e.text } });
  }
  const mla = createCiter('mla-9');
  mla.setItems(items);
  expect(mla.list(['z'])).toMatchObject({ ok: true, value: [{ text: expect.stringContaining('U of Chicago P') }] });
  expect(mla.list([])).toEqual({ ok: true, value: [] });
});

test('a source the style prints nothing for leaves the others under their own ids', () => {
  const citer = createCiter('apa-7');
  const year = { 'date-parts': [[2001]] };
  citer.setItems([
    { id: 'h', type: 'book', author: [{ family: 'Hale' }], title: 'Salt', issued: year },
    {
      id: 'j',
      type: 'interview',
      author: [{ family: 'Johnson', given: 'M' }],
      interviewer: [{ literal: 'author' }],
      issued: year,
    },
    { id: 'o', type: 'book', author: [{ family: 'Okafor' }], title: 'Goiter', issued: year },
  ]);
  const list = citer.list(['h', 'j', 'o']);
  expect(list.ok && list.value.map((e) => [e.id, e.text])).toEqual([
    ['h', 'Hale. (2001). Salt.'],
    ['o', 'Okafor. (2001). Goiter.'],
  ]);
});

test('APA cites an indirect quote by the speaker’s surname, not a generational suffix', () => {
  const citer = createCiter('apa-7');
  citer.setItems([
    { id: 'h', type: 'book', author: [{ family: 'Hale' }], title: 'Salt', issued: { 'date-parts': [[2001]] } },
  ]);
  const said = (name: string) => {
    const r = citer.render('h', 'intext', undefined, { name });
    return r.ok ? r.value.text : r.error.code;
  };
  expect(said('Martin Luther King Jr.')).toBe('(King, as cited in Hale, 2001)');
  expect(said('Henry Ford, III')).toBe('(Ford, as cited in Hale, 2001)');
  expect(said('Alexander Pope')).toBe('(Pope, as cited in Hale, 2001)');
});

test('an author named like an Object property is cited, not thrown on', () => {
  for (const style of ['mla-9', 'chicago-17-notes'] as const)
    for (const family of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
      const citer = createCiter(style);
      citer.setItems([{ id: 'a', type: 'book', title: 'T', author: [{ family, given: 'A' }] }]);
      expect(citer.render('a', 'intext').ok).toBe(true);
      expect(citer.render('a', 'entry').ok).toBe(true);
    }
});

test('a stored item with a numeric volume renders under Chicago', () => {
  const citer = createCiter('chicago-17-notes');
  citer.setItems([
    { id: 'a', type: 'article-journal', title: 'T', volume: 3, author: [{ family: 'Lee', given: 'A' }] },
  ] as never);
  expect(citer.render('a', 'noteFull')).toMatchObject({ ok: true });
  expect(citer.render('a', 'entry')).toMatchObject({ ok: true });
});
