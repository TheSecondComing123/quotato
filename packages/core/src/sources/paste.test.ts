import { describe, expect, it } from 'vitest';
import chicago from '../../../fixtures/imports/paste-chicago17.json';
import mla from '../../../fixtures/imports/paste-mla9.json';
import { splitBibliography } from './paste';

type Fixture = { html: string; text: string; entries: { html: string; fields: Record<string, unknown> }[] };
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
});

it('keeps no markup but italics marks, which it drops from the text', () => {
  const [e] = splitBibliography(
    '',
    '<p onclick="x()">Ball, Lucille. <script>alert(1)</script><em>Love, Lucy</em>. Berkley, 1996.</p>',
  );
  expect(e?.text).toBe('Ball, Lucille. Love, Lucy. Berkley, 1996.');
  expect(e?.csl.title).toBe('Love, Lucy');
});
