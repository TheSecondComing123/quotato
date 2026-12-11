import { expect, it } from 'vitest';
import * as Y from 'yjs';
import { readCslJson } from '../sources/import';
import { addUnlessKnown, findByIdentifier } from './dedup';
import { emptyForm, saveForm } from './forms';
import { createSource, tombstone } from './ydoc';

it('finds a source by DOI in any case, or by ISBN-13, and skips deleted ones', () => {
  const doc = new Y.Doc();
  const article = createSource(doc, { csl: { type: 'article-journal' }, ids: { doi: '10.1353/cj.2011.0009' } });
  const book = createSource(doc, { csl: { type: 'book' }, ids: { isbn: ['9780226309958'] } });
  expect(findByIdentifier(doc, { kind: 'doi', value: '10.1353/CJ.2011.0009' })).toBe(article);
  expect(findByIdentifier(doc, { kind: 'isbn', value: '9780226309958' })).toBe(book);
  expect(findByIdentifier(doc, { kind: 'isbn', value: '9780140154030' })).toBeUndefined();
  const page = createSource(doc, { csl: { type: 'webpage' }, ids: { url: 'https://www.loc.gov/item/96521350' } });
  expect(findByIdentifier(doc, { kind: 'url', value: 'https://www.loc.gov/item/96521350' })).toBe(page);
  expect(findByIdentifier(doc, { kind: 'url', value: 'https://www.loc.gov/item/1' })).toBeUndefined();
  for (const same of ['http://loc.gov/item/96521350/', 'https://WWW.LOC.GOV/item/96521350?utm_source=x&fbclid=y']) {
    expect(findByIdentifier(doc, { kind: 'url', value: same })).toBe(page);
  }
  expect(findByIdentifier(doc, { kind: 'url', value: 'https://www.loc.gov/item/96521350?sp=2' })).toBeUndefined();
  tombstone(doc, 'source', book);
  expect(findByIdentifier(doc, { kind: 'isbn', value: '9780226309958' })).toBeUndefined();
});

it('finds a typed web page by its URL field, and keeps a port in the key', () => {
  const doc = new Y.Doc();
  const typed = createSource(doc, {
    csl: { type: 'webpage', URL: 'https://example.org/a?x=1&amp;y=2' },
    provenance: { URL: 'typed' },
  });
  expect(findByIdentifier(doc, { kind: 'url', value: 'http://www.example.org/a/?x=1&y=2' })).toBe(typed);
  const port = createSource(doc, { csl: { type: 'webpage' }, ids: { url: 'https://example.org:8443/b' } });
  expect(findByIdentifier(doc, { kind: 'url', value: 'https://example.org:8443/b' })).toBe(port);
  expect(findByIdentifier(doc, { kind: 'url', value: 'https://example.org:9443/b' })).toBeUndefined();
  expect(findByIdentifier(doc, { kind: 'url', value: 'https://example.org:443/a?x=1&y=2' })).toBe(typed);
});

it('an import finds a typed source whose URL has an ampersand', () => {
  const doc = new Y.Doc();
  const typed = saveForm(doc, { ...emptyForm('webpage'), title: 'A', url: 'https://example.org/a?x=1&y=2' });
  const r = readCslJson(JSON.stringify({ type: 'webpage', title: 'A', URL: 'https://example.org/a?x=1&y=2' }));
  if (!r.ok) throw new Error(r.error.detail);
  expect(addUnlessKnown(doc, r.value[0]?.csl as never, {})).toEqual({ id: typed, existing: true });
});
