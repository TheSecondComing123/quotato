import { describe, expect, it } from 'vitest';
import { missingTerms, questionHints } from './hints';

describe('questionHints', () => {
  it('a how or why question with a time and place has none', () => {
    expect(questionHints('Why did Michigan iodize salt in 1924?')).toEqual([]);
    expect(questionHints('How did doctors in the 1920s convince families?')).toEqual([]);
  });
  it('a yes/no opener suggests a how / why version, once', () => {
    expect(questionHints('Did Michigan iodize salt in 1924?')).toEqual(['yesNo']);
    expect(questionHints('was iodized salt in Michigan a success?')).toEqual(['yesNo']);
  });
  it('a question with no how or why says so', () => {
    expect(questionHints('What changed in Michigan after 1924?')).toEqual(['noHowWhy']);
  });
  it('no year, decade, century or name asks for a time or place', () => {
    expect(questionHints('Why did people start eating iodized salt?')).toEqual(['noTimeOrPlace']);
    expect(questionHints('Why did the 19th century fear goiter?')).toEqual([]);
    expect(questionHints('Why do I think salt changed everything?')).toEqual(['noTimeOrPlace']);
  });
  it('three ands might be too broad', () => {
    expect(questionHints('How did salt and iodine and doctors and schools change Michigan in 1924?')).toEqual([
      'tooBroad',
    ]);
    expect(questionHints('How did salt and iodine change Michigan in 1924?')).toEqual([]);
  });
  it('an empty question has none', () => {
    expect(questionHints('   ')).toEqual([]);
  });
});

describe('missingTerms', () => {
  const terms = ['innovation', 'impact', 'influence', 'change'];
  it('lists the terms the thesis leaves out, as the project spells them', () => {
    expect(missingTerms(terms, 'Iodized salt was an innovation whose impact changed Michigan.')).toEqual(['influence']);
  });
  it('counts a longer form of a term, in any case', () => {
    expect(missingTerms(terms, 'INNOVATIONS had impacts, influenced doctors and changes followed.')).toEqual([]);
  });
  it('a term of two words needs both', () => {
    expect(missingTerms(['turning point'], 'A turning of the tide.')).toEqual(['turning point']);
    expect(missingTerms(['turning point'], 'The turning point came in 1924.')).toEqual([]);
  });
});
