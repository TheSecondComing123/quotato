import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { createCiter } from '../cite/render';
import type { Origin } from '../model/types';
import { asItem, hostileCsl, hostileString, looseJson, schemaErrors, strings } from './hostile';
import { ingest, parseDate, parseName } from './ingest';
import { sanitize } from './sanitize';

// A property test of a thousand runs takes a second or two alone; the default 5 s is too tight on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const ORIGINS: Origin[] = ['crossref', 'datacite', 'openlibrary', 'translator', 'ris', 'bibtex', 'csljson', 'typed'];
const origin = fc.constantFrom(...ORIGINS);

// Open Library's record as lookup.ts builds it: the edition, its author records and the identifier looked up.
const openLibrary = fc.record(
  {
    isbn: looseJson,
    edition: fc.oneof(
      looseJson,
      fc.record(
        {
          title: looseJson,
          subtitle: looseJson,
          authors: fc.oneof(looseJson, fc.array(fc.record({ key: looseJson }, { requiredKeys: [] }), { maxLength: 3 })),
          contributors: fc.oneof(
            looseJson,
            fc.array(fc.record({ role: looseJson, name: looseJson }, { requiredKeys: [] }), { maxLength: 3 }),
          ),
          publishers: looseJson,
          publish_places: looseJson,
          publish_date: looseJson,
        },
        { requiredKeys: [] },
      ),
    ),
    authors: fc.oneof(
      looseJson,
      fc.dictionary(
        fc.constantFrom('/authors/OL1A', '/authors/OL2A', 'undefined', '[object Object]'),
        fc.record({ name: looseJson }, { requiredKeys: [] }),
      ),
    ),
  },
  { requiredKeys: [] },
);

const raw = fc.oneof(
  { weight: 6, arbitrary: hostileCsl },
  { weight: 2, arbitrary: openLibrary },
  { weight: 2, arbitrary: looseJson },
);

const LOOKUP = [
  'type',
  'author',
  'editor',
  'translator',
  'container-author',
  'collection-editor',
  'title',
  'container-title',
  'collection-title',
  'volume',
  'issue',
  'page',
  'number',
  'publisher',
  'publisher-place',
  'issued',
  'DOI',
  'title-short',
];

describe('ingest, hostile records', () => {
  it('never throws, and keeps the input as it was', () => {
    fc.assert(
      fc.property(raw, origin, (r, o) => {
        const before = JSON.stringify(r);
        const out = ingest(r, o);
        expect(JSON.stringify(r)).toBe(before);
        if (!out.ok) expect(out.error.code).toBe('R003');
      }),
      { numRuns: 1500 },
    );
  });

  it('stores only citeproc markup, in a record that fits the schema, with one provenance per field', () => {
    fc.assert(
      fc.property(raw, origin, (r, o) => {
        const out = ingest(r, o);
        if (!out.ok) return;
        const { csl, provenance } = out.value;
        for (const s of strings(csl)) expect(sanitize(s)).toBe(s);
        expect(typeof csl.type).toBe('string');
        expect(schemaErrors(csl)).toBeUndefined();
        expect(Object.keys(provenance).sort()).toEqual(Object.keys(csl).sort());
        expect(new Set(Object.values(provenance))).toEqual(new Set(Object.keys(csl).length ? [o] : []));
      }),
      { numRuns: 1500 },
    );
  });

  it('a lookup keeps only the fields it reads from a record, and dates at one precision', () => {
    fc.assert(
      fc.property(raw, fc.constantFrom<Origin>('crossref', 'datacite'), (r, o) => {
        const out = ingest(r, o);
        if (!out.ok) return;
        for (const k of Object.keys(out.value.csl)) expect(LOOKUP).toContain(k);
        const parts = (out.value.csl.issued as { 'date-parts'?: number[][] } | undefined)?.['date-parts'];
        if (parts) expect(new Set(parts.map((p) => p.length)).size).toBe(1);
      }),
      { numRuns: 2000 },
    );
  });

  it('an Open Library record gives a book with only its own fields', () => {
    fc.assert(
      fc.property(openLibrary, (r) => {
        const out = ingest(r, 'openlibrary');
        if (!out.ok) return;
        expect(out.value.csl.type).toBe('book');
        for (const k of Object.keys(out.value.csl)) {
          expect([
            'type',
            'author',
            'translator',
            'title',
            'title-short',
            'publisher',
            'publisher-place',
            'issued',
            'ISBN',
          ]).toContain(k);
        }
      }),
      { numRuns: 1000 },
    );
  });
});

describe('parseName and parseDate, hostile strings', () => {
  it('a name is made of sanitized strings, and says something', () => {
    fc.assert(
      fc.property(hostileString, (s) => {
        const name = parseName(s);
        for (const v of strings(name)) expect(sanitize(v)).toBe(v);
        expect(
          Object.keys(name).every((k) => ['family', 'given', 'literal', 'suffix', 'non-dropping-particle'].includes(k)),
        ).toBe(true);
        expect(schemaErrors({ type: 'book', author: [name] })).toBeUndefined();
      }),
      { numRuns: 2000 },
    );
  });

  it('a date is nothing, a sanitized literal, or one or two whole-number ranges at one precision', () => {
    fc.assert(
      fc.property(hostileString, (s) => {
        const d = parseDate(s);
        if (!d) return;
        for (const v of strings(d)) expect(sanitize(v)).toBe(v);
        expect(schemaErrors({ type: 'book', issued: d })).toBeUndefined();
        const parts = d['date-parts'];
        if (!parts) return;
        expect(parts.length).toBeLessThanOrEqual(2);
        expect(new Set(parts.map((p) => p.length)).size).toBe(1);
        expect(parts.every((p) => p.length <= 3 && p.every((n) => Number.isInteger(n)))).toBe(true);
      }),
      { numRuns: 2000 },
    );
  });
});

// What ingest stores is what citeproc reads next: a record it can't render would break the project's list.
describe('ingest, then citeproc', () => {
  const engines = () => [createCiter('mla-9'), createCiter('chicago-17-notes')];
  let citers = engines();
  const fails = (csl: Parameters<typeof asItem>[0]) => {
    for (const citer of citers) {
      try {
        citer.setItems([asItem(csl)]);
        for (const mode of ['entry', 'intext', 'noteFull', 'noteShort'] as const) {
          const r = citer.render('a', mode);
          if (!r.ok) return `${mode}: ${JSON.stringify(r.error)}`;
        }
        const list = citer.list(['a']);
        if (!list.ok) return `list: ${JSON.stringify(list.error)}`;
      } catch (e) {
        return String(e);
      }
    }
  };

  it('every record it stores renders in both styles', () => {
    fc.assert(
      fc.property(hostileCsl, fc.constantFrom<Origin>('crossref', 'csljson', 'typed'), (r, o) => {
        const out = ingest(r, o);
        if (!out.ok) return;
        // citeproc 2.5.0 keeps its disambiguation keys in a plain object: an author named "constructor" breaks it.
        if (/constructor|toString|hasOwnProperty|__proto__/i.test(JSON.stringify(out.value.csl))) return;
        const why = fails(out.value.csl);
        // A throw leaves citeproc's engine broken for the next record: start again from a clean one.
        if (why) citers = engines();
        expect(why).toBeUndefined();
      }),
      { numRuns: 100 },
    );
  });
});
