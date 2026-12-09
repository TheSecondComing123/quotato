import type * as Y from 'yjs';
import { isbn13 } from '../sources/detect';
import type { ID } from './types';
import { listSources } from './ydoc';

// R5: the same DOI or ISBN pasted twice opens the existing source. DOIs are case-insensitive;
// ISBN-10 and ISBN-13 of one book match.
export function findByIdentifier(doc: Y.Doc, id: { kind: 'doi' | 'isbn'; value: string }): ID | undefined {
  const want = id.kind === 'doi' ? id.value.toLowerCase() : isbn13(id.value);
  return listSources(doc).find((s) =>
    id.kind === 'doi' ? s.ids.doi?.toLowerCase() === want : (s.ids.isbn ?? []).some((i) => isbn13(i) === want),
  )?.id;
}
