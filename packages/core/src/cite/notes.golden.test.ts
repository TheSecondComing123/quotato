import { expect, test } from 'vitest';
import * as Y from 'yjs';
import notes from '../../../fixtures/golden/notes.json';
import type { CslItem } from '../model/types';
import { createNote, createSource, listNotes, readSource } from '../model/ydoc';
import { noteCopy } from './note';
import { createCiter } from './render';

// Golden plain text: the HTML with </p><p> turned into a blank line and tags removed.
const plain = (html: string) => html.replace(/<\/p><p>/g, '\n\n').replace(/<[^>]*>/g, '');

test.each(notes.cases.map((c) => [c.id, c] as const))('%s', (_, c) => {
  // Entered as a typed note: the quote and locator a student types, no selectors.
  const doc = new Y.Doc();
  const { id: _id, ...csl } = c.source;
  const sourceId = createSource(doc, { csl: csl as Omit<CslItem, 'id'> });
  createNote(doc, { sourceId, evidence: { quote: c.quote, selectors: [], locator: c.locator as never } });
  const [note] = listNotes(doc, sourceId);
  const item = readSource(doc, sourceId)?.csl as CslItem;
  const locator = note?.evidence?.locator;

  const mla = createCiter('mla-9');
  mla.setItems([item]);
  const intext = mla.render(sourceId, 'intext', locator);
  if (!intext.ok) throw new Error(intext.error.code);
  expect(noteCopy('mla-9', note?.evidence?.quote ?? '', intext.value)).toEqual({ html: c.mla, text: plain(c.mla) });

  const chi = createCiter('chicago-17-notes');
  chi.setItems([item]);
  const full = chi.render(sourceId, 'noteFull', locator);
  if (!full.ok) throw new Error(full.error.code);
  expect(noteCopy('chicago-17-notes', note?.evidence?.quote ?? '', full.value)).toEqual({
    html: c.chicago,
    text: plain(c.chicago),
  });
});
