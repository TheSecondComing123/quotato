import type { StyleId } from '../model/types';
import type { Rendered } from './render';

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// A note copied with its citation (R8, golden/notes.json). MLA: the quote, then the parenthetical, with the
// quote's closing period moved after it. Chicago: the quote as its own paragraph, then the note.
// ponytail: double quotes inside the quote stay as typed; nested-quote conversion can come with v1's editor.
export function noteCopy(style: StyleId, quote: string, citation: Rendered): Rendered {
  const q = quote.trim();
  if (style === 'mla-9') {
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
