import { describe, expect, test } from 'vitest';
import { dropPublisherAuthor, inTextOnly, personalInterview, shortenPress, stripUrlScheme } from './postprocess';

describe('dropPublisherAuthor', () => {
  const org = { literal: 'Chicago Natural History Museum' };
  const person = { family: 'Field', given: 'Marshall' };

  test('drops an organization author that is also the publisher, from a copy', () => {
    const item = { id: 'a', type: 'book', author: [org], publisher: 'chicago natural history museum ' };
    expect(dropPublisherAuthor(item)).toEqual({ id: 'a', type: 'book', publisher: 'chicago natural history museum ' });
    expect(item.author).toEqual([org]);
  });

  test('keeps other authors', () => {
    const item = { id: 'a', type: 'book', author: [person, org], publisher: org.literal };
    expect(dropPublisherAuthor(item).author).toEqual([person]);
  });

  test('leaves people, other organizations and items without a publisher alone', () => {
    for (const item of [
      { id: 'a', type: 'book', author: [{ family: 'Chicago Natural History Museum' }], publisher: org.literal },
      { id: 'a', type: 'book', author: [org], publisher: 'Field Museum' },
      { id: 'a', type: 'book', author: [org] },
    ]) {
      expect(dropPublisherAuthor(item)).toBe(item);
    }
  });
});

describe('shortenPress', () => {
  test.each([
    ['University of Chicago Press', 'U of Chicago P'],
    ['Oxford University Press', 'Oxford UP'],
    ['University Of Chicago Press', 'U Of Chicago P'],
  ])('%s', (publisher, short) => {
    expect(shortenPress(`<i>T</i>. ${publisher}, 1989.`, publisher)).toBe(`<i>T</i>. ${short}, 1989.`);
  });

  test('MIT Press and other non-university publishers stay', () => {
    expect(shortenPress('<i>T</i>. MIT Press, 2001.', 'MIT Press')).toBe('<i>T</i>. MIT Press, 2001.');
    expect(shortenPress('<i>T</i>. University Microfilms, 1970.', 'University Microfilms')).toBe(
      '<i>T</i>. University Microfilms, 1970.',
    );
  });

  test('title text comes through unchanged', () => {
    expect(
      shortenPress(
        '<i>A History of Oxford University Press</i>. Oxford University Press, 2013.',
        'Oxford University Press',
      ),
    ).toBe('<i>A History of Oxford University Press</i>. Oxford UP, 2013.');
  });
});

describe('stripUrlScheme', () => {
  test('a plain URL loses its scheme', () => {
    expect(stripUrlScheme('Quartz, 3 Oct. 2015, https://qz.com/519572/.', 'https://qz.com/519572/')).toBe(
      'Quartz, 3 Oct. 2015, qz.com/519572/.',
    );
    expect(stripUrlScheme('Times, http://a.org/x.', 'http://a.org/x')).toBe('Times, a.org/x.');
  });

  test('DOI URLs come through unchanged', () => {
    const doi = 'U of Chicago P, 1989, https://doi.org/10.7208/chicago/9780226309965.001.0001.';
    expect(stripUrlScheme(doi, 'https://doi.org/10.7208/chicago/9780226309965.001.0001')).toBe(doi);
    // An item with both: MLA prints the DOI, and the URL isn't in the output to strip.
    expect(stripUrlScheme(doi, 'https://press.uchicago.edu/land-of-hope')).toBe(doi);
  });

  test('link targets come through unchanged', () => {
    expect(
      stripUrlScheme('<a href="https://qz.com/519572/">https://qz.com/519572/</a>.', 'https://qz.com/519572/'),
    ).toBe('<a href="https://qz.com/519572/">qz.com/519572/</a>.');
  });

  test('title text comes through unchanged', () => {
    const url = 'https://qz.com/519572/';
    expect(stripUrlScheme(`“Why https://qz.com/519572/ Went Viral.” <i>Quartz</i>, ${url}.`, url)).toBe(
      '“Why https://qz.com/519572/ Went Viral.” <i>Quartz</i>, qz.com/519572/.',
    );
    expect(stripUrlScheme('“On https://example.com.” <i>Quartz</i>.', url)).toBe(
      '“On https://example.com.” <i>Quartz</i>.',
    );
  });
});

describe('personalInterview', () => {
  const by = (interviewer: unknown) => ({ id: 'a', type: 'interview', interviewer });

  test('an interview the student did becomes a personal communication, in a copy', () => {
    const item = by([{ literal: 'author' }]);
    expect(personalInterview(item)).toEqual({ ...item, type: 'personal_communication' });
    expect(item.type).toBe('interview');
  });

  test('only an APA project leaves it out of the list', () => {
    const item = by([{ literal: 'author' }]);
    expect([inTextOnly('apa-7', item), inTextOnly('mla-9', item), inTextOnly('apa-7', by([]))]).toEqual([
      true,
      false,
      false,
    ]);
  });

  test('an interview someone else did stays a source', () => {
    const item = by([{ family: 'Terkel', given: 'Studs' }]);
    expect(personalInterview(item)).toBe(item);
    expect(personalInterview({ id: 'b', type: 'book', interviewer: [{ literal: 'author' }] })).toMatchObject({
      type: 'book',
    });
  });
});
