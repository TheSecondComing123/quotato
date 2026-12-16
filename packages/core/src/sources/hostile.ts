// Test-only generators of hostile outside input for the sources/ property tests.
import fc from 'fast-check';
import { validateSource } from '../model/gen/validate.js';
import type { CslItem } from '../model/types';

// What sanitize, detect and the readers care about, so a random join of them hits the odd cases that
// random characters almost never reach.
const PIECES = [
  '<',
  '>',
  '</',
  '/>',
  '<i>',
  '</i>',
  '<b>',
  '</b>',
  '<sup>',
  '</sup>',
  '<sub>',
  '</sub>',
  '<span class="nocase">',
  '<span class="nodecor">',
  '<span style="font-variant:small-caps;">',
  '</span>',
  '<I>',
  '<i class="x">',
  '<sc>',
  '<math>',
  '<mml:math xmlns:mml="http://www.w3.org/1998/Math/MathML">',
  '</math>',
  '</mml:math>',
  '<script>',
  '</script>',
  '<img src=x onerror=alert(1)>',
  '<svg onload=alert(1)>',
  '<!--',
  '-->',
  '<![CDATA[',
  '&',
  '&amp;',
  '&lt;',
  '&gt;',
  '&quot;',
  '&nbsp;',
  '&#60;',
  '&#x3c;',
  '&#x3E;',
  '&#0;',
  '&#xD800;',
  '&#x110000;',
  '&#99999999999;',
  '&bogus;',
  '&constructor;',
  'constructor',
  'toString',
  'summer',
  '2020–2021',
  'March 2020 – 2021',
  ';',
  '"',
  "'",
  '“',
  '”',
  '\n',
  '\r\n',
  ' ',
  '\t',
  '.',
  ', ',
  '. ',
  ',',
  '(',
  ')',
  '[',
  ']',
  '?',
  '#',
  '%',
  '%2F',
  '%2f',
  '%25',
  '%zz',
  '/',
  '\\',
  ':',
  '://',
  '@',
  '-',
  '–',
  '',
  '',
  '\ud800',
  '\udc00',
  '\u0000',
  '‮',
  'é',
  '𝒳',
  'doi:',
  'DOI ',
  'ISBN ',
  'https://',
  'http://',
  'https://doi.org/',
  'https://user:pw@',
  'www.',
  '.com',
  '10.',
  '10.1353/cj.2011.0009',
  '10.1002/(SICI)1097-4571(199806)49:8',
  '9780374500016',
  '0226309959',
  '014018998X',
  'vol. 3',
  'no. 4',
  'pp. 12-15',
  'et al.',
  ' and ',
  'Smith',
  'J',
  'van',
  'Jr.',
  '1999',
  '2020',
  'Winter 2011',
  'c. 1856',
  'a',
  'A',
  '1',
  '0',
  'x',
] as const;

const join = (parts: string[]) => parts.join('');

// A string built from the pieces, or from the pieces and a few random characters, or random characters
// alone, lone surrogates included.
export const hostileString: fc.Arbitrary<string> = fc.oneof(
  { weight: 2, arbitrary: fc.string({ maxLength: 60 }) },
  { weight: 1, arbitrary: fc.string({ unit: 'binary', maxLength: 40 }) },
  { weight: 5, arbitrary: fc.array(fc.constantFrom(...PIECES), { maxLength: 24 }).map(join) },
  {
    weight: 3,
    arbitrary: fc.array(fc.oneof(fc.constantFrom(...PIECES), fc.string({ maxLength: 5 })), { maxLength: 24 }).map(join),
  },
);

// The CSL variables the readers know, plus a few they must ignore.
export const CSL_KEYS = [
  'type',
  'title',
  'subtitle',
  'container-title',
  'author',
  'editor',
  'translator',
  'director',
  'issued',
  'accessed',
  'original-date',
  'volume',
  'issue',
  'page',
  'publisher',
  'publisher-place',
  'URL',
  'DOI',
  'ISBN',
  'genre',
  'medium',
  'note',
  'abstract',
  'custom',
] as const;

const key = fc.oneof(
  { weight: 5, arbitrary: fc.constantFrom(...CSL_KEYS) },
  { weight: 1, arbitrary: fc.constantFrom('__proto__', 'constructor', 'toString', 'hasOwnProperty', 'id') },
  { weight: 1, arbitrary: hostileString },
);

// Any JSON-shaped value, hostile strings and wrong types included, nested a few levels.
export const looseJson: fc.Arbitrary<unknown> = fc.letrec((tie) => ({
  value: fc.oneof(
    { depthSize: 'small' },
    hostileString,
    fc.integer(),
    fc.double({ noNaN: true, noDefaultInfinity: true }),
    fc.constantFrom(null, true, false, 0, -1, 1e21, ''),
    fc.array(tie('value'), { maxLength: 4 }),
    fc.dictionary(key, tie('value'), { maxKeys: 5, noNullPrototype: true }),
  ),
})).value;

// A name object or string, as lookups, files and the translator send them.
const name = fc.oneof(
  hostileString,
  looseJson,
  fc.record(
    { family: looseJson, given: looseJson, literal: looseJson, name: looseJson, suffix: looseJson },
    { requiredKeys: [] },
  ),
);

const date = fc.oneof(
  hostileString,
  looseJson,
  fc.record(
    {
      'date-parts': fc.oneof(
        looseJson,
        fc.array(fc.array(fc.oneof(fc.integer(), fc.constantFrom('2020', '', null, 'x', 1.5, -3)), { maxLength: 4 }), {
          maxLength: 3,
        }),
      ),
      season: looseJson,
      circa: looseJson,
      raw: looseJson,
      literal: looseJson,
    },
    { requiredKeys: [] },
  ),
);

// A record shaped like CSL-JSON in places and wrong-typed in others.
export const hostileCsl: fc.Arbitrary<Record<string, unknown>> = fc
  .record(
    {
      type: fc.oneof(
        fc.constantFrom(
          'book',
          'article-journal',
          'journal-article',
          'webpage',
          'chapter',
          'book-chapter',
          'interview',
        ),
        hostileString,
        looseJson,
      ),
      title: fc.oneof(hostileString, fc.array(hostileString, { maxLength: 3 }), looseJson),
      subtitle: fc.oneof(hostileString, fc.array(hostileString, { maxLength: 3 }), looseJson),
      'container-title': fc.oneof(hostileString, fc.array(hostileString, { maxLength: 3 }), looseJson),
      author: fc.oneof(fc.array(name, { maxLength: 4 }), looseJson),
      editor: fc.oneof(fc.array(name, { maxLength: 4 }), looseJson),
      issued: date,
      accessed: date,
      volume: looseJson,
      issue: looseJson,
      page: looseJson,
      publisher: looseJson,
      URL: looseJson,
      DOI: looseJson,
      ISBN: looseJson,
      genre: looseJson,
      medium: looseJson,
    },
    { requiredKeys: [] },
  )
  .chain((base) =>
    fc
      .dictionary(key, looseJson, { maxKeys: 4, noNullPrototype: true })
      .map((extra) => ({ ...extra, ...base }) as Record<string, unknown>),
  );

// Why a record's csl would not pass the schema a backup is read against, or undefined when it passes.
const UUID = '01900000-0000-7000-8000-000000000000';
export function schemaErrors(csl: Record<string, unknown>): string | undefined {
  const source = {
    id: UUID,
    order: 'a',
    csl: { ...csl, id: UUID },
    provenance: {},
    ids: {},
    blobs: {},
    annotation: '',
    createdAt: 'x',
    updatedAt: 'x',
  };
  return validateSource(source) ? undefined : JSON.stringify(validateSource.errors);
}

// Every string in a value, however deep.
export const strings = (v: unknown): string[] =>
  typeof v === 'string'
    ? [v]
    : Array.isArray(v)
      ? v.flatMap(strings)
      : v && typeof v === 'object'
        ? Object.values(v).flatMap(strings)
        : [];

// What a source's csl is to citeproc: ingest leaves out the id.
export const asItem = (csl: Omit<CslItem, 'id'>) => ({ ...csl, id: 'a' }) as CslItem;
