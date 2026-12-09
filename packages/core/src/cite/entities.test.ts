import { expect, it } from 'vitest';
import { sanitize } from '../sources/sanitize';
import { createCiter } from './render';

// Ingest stores sanitized strings, so `&` arrives as `&amp;` and a literal `<` as `&lt;`.
it('renders sanitized text once, not double-escaped', () => {
  const citer = createCiter('mla-9');
  citer.setItems([
    {
      id: 'a',
      type: 'book',
      title: sanitize('Smith & Jones: <i>Law</i> & p < 0.05'),
      author: [{ family: 'Smith' }],
      publisher: sanitize('Farrar, Straus & Giroux'),
      issued: { 'date-parts': [[2000]] },
    },
  ]);
  const r = citer.render('a', 'entry');
  expect(r.ok && r.value.text).toBe('Smith. Smith & Jones: Law & p < 0.05. Farrar, Straus & Giroux, 2000.');
  expect(r.ok && r.value.html).toContain('Farrar, Straus &#38; Giroux');
});
