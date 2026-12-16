import type { StyleId } from '../model/types';
import type { Rendered } from './render';

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// A captured quote keeps the PDF's line ends (decision 0004). Shown or copied, a line end is a space, and a
// hyphen at a line end joins the lines: dropped between two lowercase letters, kept otherwise.
// ponytail: a lowercase compound split at a line end ("quantum-\ndegenerate") loses its hyphen; a word list
// could tell them apart if students hit it.
export const readingText = (quote: string) =>
  quote
    .replace(/(\p{Ll})-\n(?=\p{Ll})/gu, '$1')
    .replace(/-\n/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

// A note copied with its citation (R8, golden/notes.json). MLA: the quote, then the parenthetical, with the
// quote's closing period moved after it, and APA the same with its author-date parenthetical. Chicago: the quote as its
// own paragraph, then the note. ponytail: APA sets a quote of 40 words or more as an indented block, citation after the
// period; add when a project's quotes run that long.
// ponytail: double quotes inside the quote stay as typed; nested-quote conversion can come with v1's editor.
export function noteCopy(style: StyleId, quote: string, citation: Rendered): Rendered {
  const q = readingText(quote);
  if (style !== 'chicago-17-notes') {
    const body = q.endsWith('.') ? q.slice(0, -1) : q;
    return {
      html: `“${escapeHtml(body)}” ${citation.html}.`,
      text: `“${body}” ${citation.text}.`,
    };
  }
  return {
    html: `<p>“${escapeHtml(q)}”</p><p>${citation.html}</p>`,
    text: `“${q}”\n\n${citation.text}`,
  };
}
