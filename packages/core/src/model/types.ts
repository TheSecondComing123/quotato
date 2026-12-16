export type ID = string; // UUIDv7
export type ISO = string; // ISO 8601 timestamp

// CSL-JSON item: one key per CSL variable. `id` always equals the Source id.
export interface CslItem {
  id: ID;
  type: string;
  [variable: string]: unknown;
}

export type StyleId = 'mla-9' | 'chicago-17-notes' | 'apa-7'; // D14: Chicago 17 in the PoC; APA 7 is V9's

// MLA and APA cite in the text with a parenthetical; Chicago cites in notes, a Full one or a Short one.
export const parenthetical = (style: StyleId) => style !== 'chicago-17-notes';

export interface Project {
  schemaVersion: number;
  minClientVersion: string;
  id: ID;
  title: string;
  style: StyleId;
  locale: 'en-US';
  nhd?: { category?: 'paper' | 'exhibit' | 'documentary' | 'website' | 'performance'; requiredTerms: string[] };
  bibliography?: { annotated: boolean; split: boolean }; // absent: both on for an NHD project, off otherwise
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
  order: string; // read as the id when absent (D12), until V5 writes fractional keys
  csl: CslItem;
  provenance: Record<string, Origin>;
  ids: { doi?: string; isbn?: string[]; url?: string };
  role?: 'primary' | 'secondary';
  collectionId?: ID;
  original?: { author: unknown[]; title?: string; issued?: unknown };
  blobs: Record<string, BlobRef>; // sha256 -> BlobRef
  removedOffsets?: Record<string, number>; // sha256 -> pageOffset of a file removed after its pages were confirmed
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
  order: string; // as Source.order
  sourceId: ID;
  evidence?: {
    quote: string;
    selectors: Selector[];
    locator?: { label: CslLocatorLabel; value: string };
    blob?: string; // the file the note is from; a clip's picture is `clip.image`
    // A region of a scanned page the student clipped (V9): [left, top, right, bottom] in PDF units from the page's top
    // left, and its PNG as a file reference, so a backup carries its bytes. `quote` is what the student typed that it says.
    clip?: { page: number; rect: [number, number, number, number]; image: BlobRef };
  };
  thinking?: { kind: 'paraphrase' | 'idea'; text: string; blind: boolean };
  // Someone quoted inside the source, and the stub of where they said it; the original is cited only through the
  // source (design, Indirect quotes), so the stub lives on the note, not as a source of its own.
  speaker?: { name: string; original?: { author: unknown[]; title?: string; issued?: unknown } };
  // {} = Unsorted. The order in a column is kept apart (ydoc.ts, orders); `order` is a filing's from before.
  questions: Record<ID, { filedAt: ISO; order?: string }>;
  primaryQuestionId?: ID; // the question whose colour the note shows; always one it's filed under
  deletedAt?: ISO;
  createdAt: ISO;
  updatedAt: ISO;
}

export const MAX_QUESTIONS = 8;

// The question ladder (topic, questions, working thesis, final thesis), append-only so every version is kept for the
// process paper; the newest of each kind is the current one.
export type LadderStep = { id: ID; createdAt: ISO } & (
  | { kind: 'topic'; text: string }
  | { kind: 'question'; questionId: ID; text: string }
  | { kind: 'thesis'; claim: string; reasons: string[]; significance: string; final: boolean }
);

export interface Question {
  id: ID;
  order: string; // as Source.order
  text: string;
  // Slot 1 to MAX_QUESTIONS; slots 1 to 3 have a highlighter. Reads give the effective slot, and 0 for a live question
  // past the eighth, which takes no filing.
  colour: number;
  deletedAt?: ISO;
  createdAt: ISO;
  updatedAt: ISO;
}
