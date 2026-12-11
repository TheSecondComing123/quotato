import type * as Y from 'yjs';
import { detect, findIsbn, type Identifier, isbn13 } from '../sources/detect';
import { unescapeText } from '../sources/sanitize';
import type { CslItem, ID, Origin, Source } from './types';
import { createSource, listSources } from './ydoc';

// R5: the same DOI, ISBN or URL pasted twice opens the existing source. DOIs are case-insensitive;
// ISBN-10 and ISBN-13 of one book match; URLs match by urlKey(), the pasted one or a typed URL field.
export function findByIdentifier(doc: Y.Doc, id: Identifier): ID | undefined {
  const want = id.kind === 'doi' ? id.value.toLowerCase() : id.kind === 'isbn' ? isbn13(id.value) : urlKey(id.value);
  return listSources(doc).find((s) =>
    id.kind === 'doi'
      ? s.ids.doi?.toLowerCase() === want
      : id.kind === 'isbn'
        ? (s.ids.isbn ?? []).some((i) => isbn13(i) === want)
        : [s.ids.url, typeof s.csl.URL === 'string' ? unescapeText(s.csl.URL) : undefined].some(
            (u) => !!u && urlKey(u) === want,
          ),
  )?.id;
}

// One page however it was copied: http or https, with or without www. or a trailing slash, and without
// tracking parameters. Path and the rest of the query stay as they are; sites differ on case.
export function urlKey(url: string): string {
  if (!URL.canParse(url)) return url; // an imported address that isn't one
  const u = new URL(url);
  for (const k of [...u.searchParams.keys()]) {
    if (/^(utm_.*|fbclid|gclid|mc_cid|mc_eid)$/i.test(k)) u.searchParams.delete(k);
  }
  const query = u.searchParams.toString();
  return `${u.host.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${query ? `?${query}` : ''}`;
}

// An imported or pasted entry: its DOI, ISBN or URL, if it has one already here, opens that source instead.
export function addUnlessKnown(
  doc: Y.Doc,
  csl: Omit<CslItem, 'id'>,
  provenance: Record<string, Origin>,
): { id: ID; existing: boolean } {
  // Stored CSL text is escaped (&amp;); identifiers are compared as written.
  const doi = typeof csl.DOI === 'string' ? detect(unescapeText(csl.DOI)) : null;
  const isbn = typeof csl.ISBN === 'string' ? findIsbn(csl.ISBN) : null;
  const url = typeof csl.URL === 'string' ? detect(unescapeText(csl.URL)) : null;
  const ids: Source['ids'] = {
    ...(doi?.kind === 'doi' && { doi: doi.value }),
    ...(isbn && { isbn: [isbn] }),
    ...(url?.kind === 'url' && { url: url.value }),
  };
  const known = [doi, isbn && ({ kind: 'isbn', value: isbn } as const), url]
    .filter((i): i is Identifier => !!i)
    .map((i) => findByIdentifier(doc, i))
    .find((id) => id);
  return known ? { id: known, existing: true } : { id: createSource(doc, { csl, provenance, ids }), existing: false };
}
