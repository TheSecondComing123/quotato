import { describe, expect, it } from 'vitest';
import { detect, isbn13 } from './detect';

describe('detect', () => {
  it.each([
    ['10.1353/cj.2011.0009', '10.1353/cj.2011.0009'],
    ['doi:10.1353/cj.2011.0009', '10.1353/cj.2011.0009'],
    ['DOI: 10.1353/cj.2011.0009.', '10.1353/cj.2011.0009'],
    ['https://doi.org/10.1353/cj.2011.0009', '10.1353/cj.2011.0009'],
    ['HTTPS://DOI.ORG/10.48550/arXiv.2412.20407', '10.48550/arXiv.2412.20407'],
    ['http://dx.doi.org/10.7208/chicago/9780226309965.001.0001', '10.7208/chicago/9780226309965.001.0001'],
    ['https://doi.org/10.1353%2Fcj.2011.0009', '10.1353/cj.2011.0009'],
    ['https://doi.org/10.1353/cj.2011.0009?via=x#top', '10.1353/cj.2011.0009'],
    ['https://doi.org/10.1000/example%28part%29', '10.1000/example(part)'],
    ['https://example.org/a?doi=10.1234%2Falpha%3Fbeta&x=1', '10.1234/alpha?beta'],
    ['(see 10.1353/cj.2011.0009),', '10.1353/cj.2011.0009'],
    ['"10.1353/cj.2011.0009";', '10.1353/cj.2011.0009'],
    ['10.1002/(SICI)1097-4571(199806)49:8', '10.1002/(SICI)1097-4571(199806)49:8'],
    ['(10.1002/(SICI)1097-4571(199806)49:8)', '10.1002/(SICI)1097-4571(199806)49:8'],
    ['Frost, Jennifer. Cinema Journal 50 (2011). https://doi.org/10.1353/cj.2011.0009.', '10.1353/cj.2011.0009'],
  ])('DOI %s', (text, value) => {
    expect(detect(text)).toEqual({ kind: 'doi', value });
  });

  it.each([
    ['9780374500016', '9780374500016'],
    ['978-0-374-50001-6', '9780374500016'],
    ['978 0 374 50001 6', '9780374500016'],
    ['ISBN 0226309959', '0226309959'],
    ['0-226-30995-9', '0226309959'],
    ['014018998X', '014018998X'],
    ['014018998x', '014018998X'],
    ['ISBN: 0226309959 2nd printing', '0226309959'],
    ['979-8-88888-888-9', '9798888888889'],
    ['978 0 374 50001 6 2nd printing', '9780374500016'],
    ['ISBN-13 978 0 374 50001 6', '9780374500016'],
    ['97900845350 00 2nd printing', '9790084535000'],
  ])('ISBN %s', (text, value) => {
    expect(detect(text)).toEqual(value === null ? null : { kind: 'isbn', value });
  });

  it('compares ISBN-10 and ISBN-13 by their ISBN-13', () => {
    expect(isbn13('014018998X')).toBe('9780140189988');
    expect(isbn13('9780140189988')).toBe('9780140189988');
    expect(isbn13('0140189981')).toBeNull();
  });

  it.each([
    ['9780374500017', 'ISBN-13 bad checksum'],
    ['0226309958', 'ISBN-10 bad checksum'],
    ['02263X9959', 'X not in the check position'],
    ['9770374500016', 'ISBN-13 without 978/979'],
    ['12345', 'too short'],
    ['10.12/abc', 'DOI prefix too short'],
    ['hello world', 'no identifier'],
    ['', 'empty'],
    ['see https://www.npr.org/2017/04/19/x', 'a URL inside a sentence'],
    ['ftp://example.com/file', 'not http or https'],
    ['https://localhost/page', 'a host with no dot'],
    ['https://ann:secret@www.npr.org/2017/04/19/x', 'a user and password'],
    ['https://ann@www.npr.org/2017/04/19/x', 'a user'],
  ])('rejects %s (%s)', (text) => {
    expect(detect(text)).toBeNull();
  });

  it.each([
    ['https://www.loc.gov/item/96521350', 'https://www.loc.gov/item/96521350'],
    [
      '  https://www.npr.org/2017/04/19/524618639/from-f-bomb\n',
      'https://www.npr.org/2017/04/19/524618639/from-f-bomb',
    ],
    ['https://www.vox.com/22215076/bridgerton#comments', 'https://www.vox.com/22215076/bridgerton'],
    ['HTTP://Example.com/A?b=1', 'http://example.com/A?b=1'],
    // A page id that passes an ISBN-10 checksum is still the page.
    ['https://openlibrary.org/works/0226309959', 'https://openlibrary.org/works/0226309959'],
  ])('URL %s', (text, value) => {
    expect(detect(text)).toEqual({ kind: 'url', value });
  });
});

describe('detect, large input', () => {
  it('a DOI followed by a long run of closing brackets is read in linear time', () => {
    const start = performance.now();
    expect(detect(`10.1234/a${')'.repeat(200_000)}`)).toEqual({ kind: 'doi', value: '10.1234/a' });
    expect(performance.now() - start).toBeLessThan(1500);
  });
});
