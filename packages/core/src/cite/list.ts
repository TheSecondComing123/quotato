import type { ID, Project, Source } from '../model/types';
import type { Entry, Rendered } from './render';

export type Section = { heading?: string; entries: (Entry & { annotation?: string })[] };

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const listTitle = (style: Project['style'], annotated: boolean) =>
  annotated
    ? 'Annotated Bibliography'
    : style === 'mla-9'
      ? 'Works Cited'
      : style === 'apa-7'
        ? 'References'
        : 'Bibliography';

// NHD's split. A source not yet marked either way gets its own heading, so the paste shows it rather than filing
// it under a guess.
const SECTIONS = [
  ['Primary Sources', 'primary'],
  ['Secondary Sources', 'secondary'],
  ['Not Marked Primary or Secondary', undefined],
] as const;

// Split, each section is a bibliography of its own, so a repeated author's dash never starts one.
export const listGroups = (sources: Source[], split: boolean): ID[][] =>
  split
    ? SECTIONS.map(([, role]) => sources.filter((s) => s.role === role).map((s) => s.id))
    : [sources.map((s) => s.id)];

export function arrange(
  entries: Entry[],
  sources: Source[],
  options: { annotated: boolean; split: boolean },
): Section[] {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const withNotes = entries.map((e) => {
    const annotation = options.annotated ? byId.get(e.id)?.annotation.replace(/\s+/g, ' ').trim() : '';
    return annotation ? { ...e, annotation } : e;
  });
  if (!options.split) return [{ entries: withNotes }];
  return SECTIONS.map(([heading, role]) => ({
    heading,
    entries: withNotes.filter((e) => byId.get(e.id)?.role === role),
  })).filter((s) => s.entries.length);
}

// citeproc's style spans are classes in the app (render.ts); a paste into Docs or Word drops classes, so they go
// out as inline styles. `html` here is already purified: spans carry a class and nothing else.
const INLINE: Record<string, string> = {
  'csl-roman': 'font-style:normal',
  'csl-small-caps': 'font-variant:small-caps',
  'csl-no-small-caps': 'font-variant:normal',
  'csl-no-bold': 'font-weight:normal',
  'csl-no-underline': 'text-decoration:none',
  'csl-underline': 'text-decoration:underline',
  'csl-baseline': 'vertical-align:baseline',
};
export const inlineStyles = (html: string) =>
  html.replace(/<span class="([^"]*)">/g, (_, c: string) => (INLINE[c] ? `<span style="${INLINE[c]}">` : '<span>'));

// The whole list as one paste: the title, each section's heading, each entry with a hanging indent and its
// annotation as an indented paragraph below it.
export function listCopy(title: string, sections: Section[]): Rendered {
  const html = ['<meta charset="utf-8">', `<p style="text-align:center">${escapeHtml(title)}</p>`];
  const text = [title];
  for (const s of sections) {
    if (s.heading) {
      html.push(`<p><b>${escapeHtml(s.heading)}</b></p>`);
      text.push('', s.heading);
    }
    for (const e of s.entries) {
      html.push(`<p style="margin:0 0 0 0.5in;text-indent:-0.5in">${inlineStyles(e.html)}</p>`);
      text.push('', e.text);
      if (e.annotation) {
        html.push(`<p style="margin:0 0 0 0.5in">${escapeHtml(e.annotation)}</p>`);
        text.push(e.annotation);
      }
    }
  }
  return { html: html.join(''), text: text.join('\n') };
}
