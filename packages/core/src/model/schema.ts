// JSON Schema (draft-07) for records read out of a doc. Unknown keys are allowed so newer files still validate;
// cross-record rules (caps, uniqueness, csl.id === id) live in code, not here.
const id = { type: 'string', pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' };
const iso = { type: 'string', minLength: 1 };
const sha256 = { type: 'string', pattern: '^[0-9a-f]{64}$' };
const int = (minimum: number) => ({ type: 'integer', minimum });

export const blobRefSchema = {
  type: 'object',
  required: ['sha256', 'mime', 'bytes', 'name'],
  properties: {
    sha256,
    mime: { type: 'string' },
    bytes: int(0),
    name: { type: 'string' },
    pageOffset: { type: 'integer' },
    pageText: { type: 'object', required: ['extractor', 'sha256'], properties: { extractor: int(1), sha256 } },
  },
} as const;

export const selectorSchema = {
  oneOf: [
    {
      type: 'object',
      required: ['type', 'exact', 'prefix', 'suffix'],
      properties: {
        type: { const: 'TextQuoteSelector' },
        exact: { type: 'string', minLength: 1 },
        prefix: { type: 'string' },
        suffix: { type: 'string' },
      },
    },
    {
      type: 'object',
      required: ['type', 'start', 'end'],
      properties: { type: { const: 'TextPositionSelector' }, start: int(0), end: int(0) },
    },
    {
      type: 'object',
      required: ['type', 'page', 'extractor'],
      properties: { type: { const: 'PageSelector' }, page: int(1), extractor: int(1) },
    },
  ],
} as const;

export const projectSchema = {
  type: 'object',
  required: ['schemaVersion', 'minClientVersion', 'id', 'title', 'style', 'locale', 'createdAt'],
  properties: {
    schemaVersion: int(1),
    minClientVersion: { type: 'string' },
    id,
    title: { type: 'string' },
    style: { enum: ['mla-9', 'chicago-17-notes', 'apa-7'] },
    locale: { const: 'en-US' },
    nhd: {
      type: 'object',
      required: ['requiredTerms'],
      properties: {
        category: { enum: ['paper', 'exhibit', 'documentary', 'website', 'performance'] },
        requiredTerms: { type: 'array', items: { type: 'string' } },
      },
    },
    bibliography: {
      type: 'object',
      required: ['annotated', 'split'],
      properties: { annotated: { type: 'boolean' }, split: { type: 'boolean' } },
    },
    createdAt: iso,
  },
} as const;

// The CSL variables the app reads as structures (the form, checks, citeproc): names and dates.
const str = { type: 'string' };
const nameList = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      family: str,
      given: str,
      literal: str,
      suffix: str,
      'dropping-particle': str,
      'non-dropping-particle': str,
    },
  },
};
const datePart = { anyOf: [{ type: 'integer' }, { type: 'string' }] };
const date = {
  type: 'object',
  properties: {
    'date-parts': { type: 'array', items: { type: 'array', items: datePart } },
    season: datePart,
    literal: str,
    raw: str,
  },
};
const NAMES = [
  'author',
  'chair',
  'collection-editor',
  'compiler',
  'composer',
  'container-author',
  'contributor',
  'curator',
  'director',
  'editor',
  'editorial-director',
  'editor-translator',
  'executive-producer',
  'guest',
  'host',
  'illustrator',
  'interviewer',
  'narrator',
  'organizer',
  'original-author',
  'performer',
  'producer',
  'recipient',
  'reviewed-author',
  'script-writer',
  'series-creator',
  'translator',
] as const;
const DATES = ['accessed', 'available-date', 'event-date', 'issued', 'original-date', 'submitted'] as const;

const order = { type: 'string', minLength: 1 };

export const sourceSchema = {
  type: 'object',
  required: ['id', 'csl', 'provenance', 'ids', 'blobs', 'annotation', 'createdAt', 'updatedAt'],
  properties: {
    id,
    order,
    csl: {
      type: 'object',
      required: ['id', 'type'],
      properties: {
        id,
        type: str,
        ...Object.fromEntries(NAMES.map((k) => [k, nameList])),
        ...Object.fromEntries(DATES.map((k) => [k, date])),
      },
    },
    provenance: { type: 'object', additionalProperties: { type: 'string' } },
    ids: {
      type: 'object',
      properties: {
        doi: { type: 'string' },
        isbn: { type: 'array', items: { type: 'string' } },
        url: { type: 'string' },
      },
    },
    role: { enum: ['primary', 'secondary'] },
    blobs: { type: 'object', additionalProperties: blobRefSchema },
    removedOffsets: { type: 'object', additionalProperties: { type: 'integer' } },
    annotation: { type: 'string' },
    lookup: { enum: ['pending', 'done', 'failed'] },
    deletedAt: iso,
    createdAt: iso,
    updatedAt: iso,
  },
} as const;

export const noteSchema = {
  type: 'object',
  required: ['id', 'sourceId', 'questions', 'createdAt', 'updatedAt'],
  properties: {
    id,
    order,
    sourceId: id,
    evidence: {
      type: 'object',
      required: ['quote', 'selectors'],
      properties: {
        quote: { type: 'string', minLength: 1 }, // typed notes have no cap; the reader's 5,000 is per message
        selectors: { type: 'array', items: selectorSchema },
        locator: { type: 'object', required: ['label', 'value'] },
        blob: sha256,
        clip: {
          type: 'object',
          required: ['page', 'rect', 'image'],
          properties: {
            page: int(1),
            rect: { type: 'array', minItems: 4, maxItems: 4, items: { type: 'number', minimum: 0 } },
            image: {
              ...blobRefSchema,
              properties: { ...blobRefSchema.properties, mime: { const: 'image/png' }, bytes: int(1) },
            },
          },
        },
      },
    },
    // An indirect quote's stub (V6): it goes to citeproc, so its names and date are shaped as a source's.
    speaker: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', minLength: 1 },
        original: { type: 'object', required: ['author'], properties: { author: nameList, title: str, issued: date } },
      },
    },
    thinking: {
      type: 'object',
      required: ['kind', 'text', 'blind'],
      properties: { kind: { enum: ['paraphrase', 'idea'] }, text: { type: 'string' }, blind: { type: 'boolean' } },
    },
    questions: {
      type: 'object',
      propertyNames: id,
      // `order` is from before V5 kept it apart; an older backup still has it.
      additionalProperties: { type: 'object', required: ['filedAt'], properties: { order, filedAt: iso } },
    },
    primaryQuestionId: id,
    deletedAt: iso,
    createdAt: iso,
    updatedAt: iso,
  },
} as const;

export const questionSchema = {
  type: 'object',
  required: ['id', 'text', 'colour', 'createdAt', 'updatedAt'],
  properties: {
    id,
    order,
    text: { type: 'string' },
    colour: { type: 'integer', minimum: 1, maximum: 8 },
    deletedAt: iso,
    createdAt: iso,
    updatedAt: iso,
  },
} as const;
