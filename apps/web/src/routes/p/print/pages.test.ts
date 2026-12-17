import { expect, it } from 'vitest';
import { pagesOf } from './pages.ts';

const note = { quote: 300, thought: 120, cite: 20 };

it('is one page for next to nothing', () => {
  expect(pagesOf({ notes: [], entries: [], questions: 0, sections: 0 })).toBe(1);
  expect(pagesOf({ notes: [note], entries: [{ text: 150, annotation: 0 }], questions: 1, sections: 2 })).toBe(1);
});

it('grows with the notes and the entries, about a page for every eight notes with thoughts', () => {
  const few = pagesOf({ notes: Array(16).fill(note), entries: [], questions: 2, sections: 2 });
  const many = pagesOf({ notes: Array(160).fill(note), entries: [], questions: 2, sections: 2 });
  expect(few).toBeGreaterThanOrEqual(2);
  expect(many).toBeGreaterThan(few * 8);
  expect(
    pagesOf({ notes: [], entries: Array(80).fill({ text: 200, annotation: 160 }), questions: 0, sections: 1 }),
  ).toBeGreaterThan(8);
});
