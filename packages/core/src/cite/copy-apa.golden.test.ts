import { expect, test } from 'vitest';
import * as Y from 'yjs';
import copy from '../../../fixtures/golden/copy-apa.json';
import type { CslItem, Note } from '../model/types';
import { createNote, createSource, listNotes, readSource } from '../model/ydoc';
import { noteCopy } from './note';
import { createCiter } from './render';

const plain = (html: string) => html.replace(/<[^>]*>/g, '');

test.each(copy.cases.map((c) => [c.id, c] as const))('%s', (_, c) => {
  const doc = new Y.Doc();
  const { id: _id, ...csl } = c.source;
  const sourceId = createSource(doc, { csl: csl as Omit<CslItem, 'id'> });
  const speaker =
    'speaker' in c
      ? ({ ...c.speaker, ...('original' in c && { original: c.original }) } as Note['speaker'])
      : undefined;
  createNote(doc, {
    sourceId,
    evidence: { quote: c.quote, selectors: [], locator: c.locator as never },
    ...(speaker && { speaker }),
  });
  const [note] = listNotes(doc, sourceId);
  const citer = createCiter('apa-7');
  citer.setItems([readSource(doc, sourceId)?.csl as CslItem]);
  const cite = citer.render(sourceId, 'intext', note?.evidence?.locator, note?.speaker);
  if (!cite.ok) throw new Error(cite.error.code);
  expect(noteCopy('apa-7', note?.evidence?.quote ?? '', cite.value)).toEqual({ html: c.html, text: plain(c.html) });
  const entries = citer.list([sourceId]);
  if (!entries.ok) throw new Error(entries.error.code);
  const want = 'entry' in c ? [c.entry] : c.bibliography;
  expect(entries.value.map((e) => e.html)).toEqual(want);
});
