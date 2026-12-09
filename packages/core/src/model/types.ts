export type ID = string; // UUIDv7
export type ISO = string; // ISO 8601 timestamp

// CSL-JSON item: one key per CSL variable. `id` always equals the Source id.
export interface CslItem {
  id: ID;
  type: string;
  [variable: string]: unknown;
}

export type StyleId = 'mla-9' | 'chicago-17-notes'; // D14: Chicago 17 in the PoC

export interface Project {
  schemaVersion: number;
  minClientVersion: string;
  id: ID;
  title: string;
  style: StyleId;
  locale: 'en-US';
  nhd?: { category?: 'paper' | 'exhibit' | 'documentary' | 'website' | 'performance'; requiredTerms: string[] };
  createdAt: ISO;
}

export type Origin = 'crossref' | 'datacite' | 'openlibrary' | 'translator' | 'ris' | 'bibtex' | 'csljson' | 'typed';

export interface BlobRef {
  sha256: string;
  mime: string;
  bytes: number;
  name: string;
  pageOffset?: number; // printed page = physical page + offset
  pageText?: { extractor: number; sha256: string };
}

export interface Source {
  id: ID;
  csl: CslItem;
  provenance: Record<string, Origin>;
  ids: { doi?: string; isbn?: string[]; url?: string };
  role?: 'primary' | 'secondary';
  collectionId?: ID;
  original?: { author: unknown[]; title?: string; issued?: unknown };
  blobs: Record<string, BlobRef>; // sha256 -> BlobRef
  sourcing?: { who?: string; goodFor?: string; limits?: string };
  annotation: string;
  lookup?: 'pending' | 'done' | 'failed';
  deletedAt?: ISO;
  createdAt: ISO;
  updatedAt: ISO;
}

export type CslLocatorLabel =
  | 'page'
  | 'folio'
  | 'line'
  | 'column'
  | 'figure'
  | 'chapter'
  | 'volume'
  | 'section'
  | 'note'
  | 'paragraph'
  | 'timestamp';

export type Selector =
  | { type: 'TextQuoteSelector'; exact: string; prefix: string; suffix: string }
  | { type: 'TextPositionSelector'; start: number; end: number }
  | { type: 'PageSelector'; page: number; extractor: number };

export interface Note {
  id: ID;
  sourceId: ID;
  evidence?: {
    quote: string;
    selectors: Selector[];
    locator?: { label: CslLocatorLabel; value: string };
    blob?: string;
    clip?: { page: number; rect: [number, number, number, number] };
  };
  thinking?: { kind: 'paraphrase' | 'idea'; text: string; blind: boolean };
  speaker?: { name: string; originalId?: ID };
  questions: Record<ID, { order: string; filedAt: ISO }>; // no logic in the PoC; {} = Unsorted
  primaryQuestionId?: ID;
  deletedAt?: ISO;
  createdAt: ISO;
  updatedAt: ISO;
}
