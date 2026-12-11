import type * as Y from 'yjs';
import { type Identifier, isbn13 } from '../sources/detect';
import type { ID } from './types';
import { listSources } from './ydoc';

// R5: the same DOI, ISBN or URL pasted twice opens the existing source. DOIs are case-insensitive;
// ISBN-10 and ISBN-13 of one book match. URLs match as detect() wrote them (V3 normalizes further).
export function findByIdentifier(doc: Y.Doc, id: Identifier): ID | undefined {
  const want = id.kind === 'doi' ? id.value.toLowerCase() : id.kind === 'isbn' ? isbn13(id.value) : id.value;
  return listSources(doc).find((s) =>
    id.kind === 'doi'
      ? s.ids.doi?.toLowerCase() === want
      : id.kind === 'isbn'
        ? (s.ids.isbn ?? []).some((i) => isbn13(i) === want)
        : s.ids.url === want,
  )?.id;
}
