import { expect, test } from 'vitest';
import * as Y from 'yjs';
import copy from '../../../fixtures/golden/copy.json';
import type { CslItem, Note } from '../model/types';
import { createNote, createSource, listNotes, readSource } from '../model/ydoc';
import { noteCopy } from './note';
import { createCiter, type Mode } from './render';

// Golden plain text: the HTML with </p><p> turned into a blank line and tags removed (as notes.json).
const plain = (html: string) => html.replace(/<\/p><p>/g, '\n\n').replace(/<[^>]*>/g, '');

test.each(copy.cases.map((c) => [c.id, c] as const))('%s', (_, c) => {
  // The short title a lookup or the form stores: the title before its colon (derived.json N4).
  const doc = new Y.Doc();
  const { id: _id, ...csl } = c.source;
  const [short, rest] = csl.title.split(':');
  const sourceId = createSource(doc, { csl: { ...csl, ...(rest && { 'title-short': short }) } as Omit<CslItem, 'id'> });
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
  const citer = createCiter(c.style as 'mla-9' | 'chicago-17-notes');
  citer.setItems([readSource(doc, sourceId)?.csl as CslItem]);
  const mode = (c.mode === 'inText' ? 'intext' : c.mode) as Mode;
  const cite = citer.render(sourceId, mode, note?.evidence?.locator, note?.speaker);
  if (!cite.ok) throw new Error(cite.error.code);
  expect(noteCopy(c.style as 'mla-9', note?.evidence?.quote ?? '', cite.value)).toEqual({
    html: c.html,
    text: plain(c.html),
  });
  if ('entry' in c)
    expect(citer.render(sourceId, 'entry')).toEqual({ ok: true, value: { html: c.entry, text: plain(c.entry) } });
});

// Past copy.json: an abbreviation keeps its period before "quoted in".
test('Chicago: an undated original keeps n.d.’s period, and a name ending in one keeps it', () => {
  const citer = createCiter('chicago-17-notes');
  citer.setItems([{ id: 'hale', type: 'book', title: 'Alpha', author: [{ family: 'Hale', given: 'R.' }] } as CslItem]);
  const said = (speaker: Note['speaker']) => {
    const r = citer.render('hale', 'noteFull', undefined, speaker);
    return r.ok ? r.value.text : r.error.code;
  };
  expect(
    said({
      name: 'Booker T. Washington',
      original: { author: [{ family: 'Washington', given: 'Booker T.' }], title: 'Atlanta Exposition Address' },
    }),
  ).toBe('Booker T. Washington, “Atlanta Exposition Address,” n.d., quoted in R. Hale, Alpha (n.d.).');
  expect(
    said({ name: 'Martin Luther King Jr.', original: { author: [{ family: 'King Jr.', given: 'Martin Luther' }] } }),
  ).toBe('Martin Luther King Jr., quoted in R. Hale, Alpha (n.d.).');
  const short = (title: string) => {
    const r = citer.render('hale', 'noteShort', undefined, {
      name: 'Pope',
      original: { author: [{ family: 'Pope' }], title },
    });
    return r.ok ? r.value.text : r.error.code;
  };
  expect(short('Address')).toBe('Pope, “Address,” quoted in Hale, Alpha.');
  expect(short('Is It True?')).toBe('Pope, “Is It True?” quoted in Hale, Alpha.');
});
