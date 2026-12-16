import { describe, expect, it } from 'vitest';
import chicagoGolden from '../../../fixtures/golden/chicago17.json';
import chicagoV1 from '../../../fixtures/golden/chicago17-v1.json';
import mlaGolden from '../../../fixtures/golden/mla9.json';
import mlaV1 from '../../../fixtures/golden/mla9-v1.json';
import chicago from '../../../fixtures/imports/paste-chicago17.json';
import mla from '../../../fixtures/imports/paste-mla9.json';
import { splitBibliography } from './paste';
import { sanitize } from './sanitize';

type Fixture = {
  html: string;
  text: string;
  entries: { golden: string; html: string; fields: Record<string, unknown> }[];
};
const goldens = [mlaGolden, mlaV1, chicagoGolden, chicagoV1].flatMap(
  (g) => g.cases as { id: string; input: Record<string, unknown> }[],
);
const inputOf = (golden: string) => goldens.find((c) => c.id === golden.split(' ')[1])?.input ?? {};
const KEYS = ['author', 'title', 'container-title', 'issued', 'URL', 'volume', 'issue'];
const plain = (html: string) => html.replace(/<[^>]*>/g, '');

// What a paste can't give: the fixture's fields are the goldens' inputs, which know more than the entry
// says or store it differently.
const UNREADABLE: Record<string, string> = {
  'Bearden, Romare.': 'the golden input has no issued date, though the entry prints 1975',
  'Pontikes, Elizabeth, et al.': '"et al." hides two authors; the inner quotes are straight in the input',
  'Kershaw, Alex.': 'the input spells the apostrophe straight',
  '<i>Argentina Transportation</i>.': 'the input keeps the URL without its scheme',
};

describe.each([
  ['MLA 9', mla as Fixture],
  ['Chicago 17', chicago as Fixture],
])('a pasted %s list', (_, f) => {
  it('splits into one item per entry, from the HTML and from plain text, each keeping its text', () => {
    const want = f.entries.map((e) => plain(e.html));
    expect(splitBibliography(f.text, f.html).map((e) => e.text)).toEqual(want);
    expect(splitBibliography(f.text).map((e) => e.text)).toEqual(want);
  });

  it.each(f.entries.map((e) => [plain(e.html).slice(0, 50), e] as const))('reads %s', (_, e) => {
    const [got] = splitBibliography(plain(e.html), `<p>${e.html}</p>`);
    const read = Object.fromEntries(KEYS.filter((k) => got?.csl[k] !== undefined).map((k) => [k, got?.csl[k]]));
    const pending = Object.keys(UNREADABLE).find((k) => e.html.startsWith(k));
    if (pending) expect(read).not.toEqual(e.fields);
    else expect(read).toEqual(e.fields);
  });

  it.each(
    f.entries.filter((e) => inputOf(e.golden).type === 'book').map((e) => [plain(e.html).slice(0, 50), e] as const),
  )('reads the imprint of %s, from HTML and from plain text', (_, e) => {
    const want = inputOf(e.golden);
    for (const [got] of [splitBibliography(plain(e.html), `<p>${e.html}</p>`), splitBibliography(plain(e.html))]) {
      expect([got?.csl.title, got?.csl.publisher, got?.csl['publisher-place']]).toEqual(
        [want.title, want.publisher, want['publisher-place']].map((v) =>
          // The styles print a straight apostrophe curled.
          typeof v === 'string' ? sanitize(v).replace(/'/g, '’') : v,
        ),
      );
    }
  });
});

it('keeps no markup but italics marks, which it drops from the text', () => {
  const [e] = splitBibliography(
    '',
    '<p onclick="x()">Ball, Lucille. <script>alert(1)</script><em>Love, Lucy</em>. Berkley, 1996.</p>',
  );
  expect(e?.text).toBe('Ball, Lucille. Love, Lucy. Berkley, 1996.');
  expect(e?.csl.title).toBe('Love, Lucy');
});

it('reads a journal set roman in plain text, in Chicago and MLA', () => {
  const [chi] = splitBibliography(
    'Ballek, Barry J. “When the Ends Justify the Means.” Presidential Studies Quarterly 22, no. 4 (1992): 679–96. https://doi.org/10.2307/27551031.',
  );
  expect(chi?.csl).toMatchObject({
    type: 'article-journal',
    title: 'When the Ends Justify the Means',
    'container-title': 'Presidential Studies Quarterly',
    volume: '22',
    issue: '4',
    page: '679–96',
  });
  const [mla] = splitBibliography(
    'Goldman, Anne. “Questions of Transport.” The Georgia Review, vol. 64, no. 1, 2010, pp. 69-88.',
  );
  expect(mla?.csl).toMatchObject({
    type: 'article-journal',
    'container-title': 'The Georgia Review',
    volume: '64',
    issue: '1',
    page: '69-88',
  });
});

it('reads a plain-text title only before an imprint, and a city with a comma', () => {
  const [book] = splitBibliography('Lee, Ann. A Life. Washington, DC: Beacon Press, 2020.');
  expect(book?.csl).toMatchObject({ title: 'A Life', publisher: 'Beacon Press', 'publisher-place': 'Washington, DC' });
  for (const text of [
    'Griffin, Robert K. [Liberian Senate]. Drawing. c. 1856. Library of Congress (96521350). https://www.loc.gov/item/96521350.',
    'Maps of Liberia, 1830 to 1870. Digital collection. Library of Congress. https://www.loc.gov/collections/maps-of-liberia-1830-to-1870/',
  ]) {
    const [e] = splitBibliography(text);
    expect(['Drawing', 'Digital collection']).not.toContain(e?.csl.title);
  }
});

it('reads clipboard HTML whose numeric entities name no character', () => {
  const [e] = splitBibliography('', '<p>Ball, Lucille. A &#a; B &#99999999999; C &#x110000; D &#xD800;.</p>');
  expect(e?.text).toBe('Ball, Lucille. A &#a; B � C � D �.');
});

it('stores a field cut through a tag as balanced markup', () => {
  const [e] = splitBibliography('Lee, Ann. <i>A. B</i>. Beacon Press, 2020.');
  expect([e?.csl.title, e?.csl.publisher]).toEqual(['<i>A</i>', 'B. Beacon Press']);
  expect(splitBibliography('<span class="nodecor">. February 12, 1991')[0]?.csl.title).toBe(
    '<span class="nodecor"></span>',
  );
});
