import { expect, test } from 'vitest';
import { noteCopy, readingText } from './note';

test('a captured quote reads as one line: line ends are spaces and a word split at a line end is joined', () => {
  const captured = 'Today, education is perhaps the most important func-\ntion of state and\nlocal governments.';
  expect(readingText(captured)).toBe(
    'Today, education is perhaps the most important function of state and local governments.',
  );
  // Only a hyphen between two lowercase letters is a split word; any other keeps its hyphen and loses the line end.
  expect(readingText('the 1954-\n1955 terms, and the post-Brown II-\nera rules')).toBe(
    'the 1954-1955 terms, and the post-Brown II-era rules',
  );
  expect(noteCopy('mla-9', 'func-\ntion.', { html: '(p. 1)', text: '(p. 1)' }).text).toBe('“function” (p. 1).');
});
