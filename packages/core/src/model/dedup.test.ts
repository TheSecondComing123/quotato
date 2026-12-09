import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { findByIdentifier } from './dedup';
import { createSource, tombstone } from './ydoc';

it('finds a source by DOI in any case, or by ISBN-13, and skips deleted ones', () => {
  const doc = new Y.Doc();
  const article = createSource(doc, { csl: { type: 'article-journal' }, ids: { doi: '10.1353/cj.2011.0009' } });
  const book = createSource(doc, { csl: { type: 'book' }, ids: { isbn: ['9780226309958'] } });
  expect(findByIdentifier(doc, { kind: 'doi', value: '10.1353/CJ.2011.0009' })).toBe(article);
  expect(findByIdentifier(doc, { kind: 'isbn', value: '9780226309958' })).toBe(book);
  expect(findByIdentifier(doc, { kind: 'isbn', value: '9780140154030' })).toBeUndefined();
  tombstone(doc, 'source', book);
  expect(findByIdentifier(doc, { kind: 'isbn', value: '9780226309958' })).toBeUndefined();
});
