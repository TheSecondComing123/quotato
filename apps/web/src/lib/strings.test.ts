import { expect, test } from 'vitest';
import { strings } from './strings';

test('an APA title finding in capitals or lowercase asks for sentence case, not title case', () => {
  for (const reason of ['caps', 'lower']) {
    expect(strings.finding({ code: 'Q005', reason, queue: [] })).toMatch(/^This title is .* APA wants a capital/);
    expect(strings.finding({ code: 'Q005', reason })).toContain('Titles get a capital on each main word.');
  }
});
