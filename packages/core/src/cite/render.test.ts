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
