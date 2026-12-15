import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { overlaps } from './overlap';

const shared = (o: string, p: string) => overlaps(o, p).map(([s, e]) => p.slice(s, e));

describe('overlaps', () => {
  const quote = 'In 1924 Michigan added iodine to table salt, and goiter rates fell within a decade.';
  it('marks three or more words in a row from the original', () => {
    expect(shared(quote, 'Officials added iodine to table salt so fewer people got sick.')).toEqual([
      'added iodine to table salt',
    ]);
  });
  it('ignores case and punctuation', () => {
    expect(shared(quote, 'Goiter Rates Fell, within a decade!')).toEqual(['Goiter Rates Fell, within a decade']);
  });
  it('leaves names, dates and numbers out of the count', () => {
    expect(shared(quote, 'By 1934, in Michigan, the change worked.')).toEqual([]);
    expect(shared(quote, 'They said in 1924 Michigan added it.')).toEqual([]); // two counted words: added, in
    expect(shared('Hale wrote on March 3 about it.', 'Hale wrote on March 3 too.')).toEqual(['Hale wrote on March 3']);
  });
  it('does not join two short matches into one', () => {
    expect(shared('the red barn and the blue house', 'red barn blue house')).toEqual([]);
  });
  it('finds nothing in a true paraphrase', () => {
    expect(shared(quote, 'Once the state fortified its salt, thyroid swelling dropped over ten years.')).toEqual([]);
  });
  it('a paraphrase that copies the original whole is one range', () => {
    expect(shared(quote, quote)).toEqual([quote.slice(0, -1)]);
  });
  it('ranges are in order, inside the text, and never overlap', () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (o, p) => {
        let last = 0;
        for (const [s, e] of overlaps(o, p)) {
          expect(s).toBeGreaterThanOrEqual(last);
          expect(e).toBeGreaterThan(s);
          expect(e).toBeLessThanOrEqual(p.length);
          last = e;
        }
      }),
    );
  });
});
