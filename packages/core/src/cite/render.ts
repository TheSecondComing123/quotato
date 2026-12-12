/// <reference path="./citeproc.d.ts" />
import CSL from 'citeproc';
import { err, ok, type Result } from '../errors';
import type { CslItem, StyleId } from '../model/types';
import chicago from './gen/chicago-17-notes.json';
import enUS from './gen/en-US.json';
import mla from './gen/mla-9.json';
import { dropPublisherAuthor, shortenPress, stripUrlScheme } from './postprocess';

export type Mode = 'entry' | 'intext' | 'bibliography' | 'noteFull' | 'noteShort';
export type Locator = { label: string; value: string };
export type Rendered = { html: string; text: string };
export type Entry = Rendered & { id: string };

const styles: Record<StyleId, unknown> = { 'mla-9': mla, 'chicago-17-notes': chicago };

// citeproc's html format with its inline style attributes swapped for classes: the sanitizer keeps
// only `class`, and italics stay <i> so they survive a paste.
CSL.Output.Formats.quotato = {
  ...CSL.Output.Formats.html,
  '@font-style/normal': '<span class="csl-roman">%%STRING%%</span>',
  '@font-variant/small-caps': '<span class="csl-small-caps">%%STRING%%</span>',
  '@font-variant/normal': '<span class="csl-no-small-caps">%%STRING%%</span>',
  '@font-weight/normal': '<span class="csl-no-bold">%%STRING%%</span>',
  '@text-decoration/none': '<span class="csl-no-underline">%%STRING%%</span>',
  '@text-decoration/underline': '<span class="csl-underline">%%STRING%%</span>',
  '@vertical-align/baseline': '<span class="csl-baseline">%%STRING%%</span>',
};

// Same escaping as citeproc's html text_escape, so item values can be found in its output.
const escapeHtml = (s: string) => s.replace(/&/g, '&#38;').replace(/</g, '&#60;').replace(/>/g, '&#62;');

// Stored strings are sanitized, so text characters arrive as &amp; &lt; &gt; (sources/sanitize.ts).
// citeproc reads plain characters (it parses only its own tags) and escapes its HTML output itself.
export function unescapeText(v: unknown): unknown {
  if (typeof v === 'string') return v.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  if (Array.isArray(v)) return v.map(unescapeText);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unescapeText(x)]));
  return v;
}

export function createCiter(style: StyleId) {
  const items = new Map<string, CslItem>();
  const engine = new CSL.Engine(
    { retrieveLocale: () => structuredClone(enUS), retrieveItem: (id) => items.get(id) },
    structuredClone(styles[style]),
    'en-US',
    true,
  );

  function once(id: string, mode: Mode, format: 'quotato' | 'text', locator?: Locator): string {
    engine.setOutputFormat(format);
    if (mode === 'entry' || mode === 'bibliography') {
      const bib = engine.makeBibliography({ select: [{ field: 'id', value: id }] });
      return (bib ? (bib[1][0] ?? '') : '').replace(/^\s*<div class="csl-entry">|<\/div>\s*$/g, '').trim();
    }
    // Explicit positions: full = first, short = subsequent, never ibid.
    const cite = { id, position: mode === 'noteShort' ? 1 : 0 };
    return engine.makeCitationCluster([locator ? { ...cite, locator: locator.value, label: locator.label } : cite]);
  }

  return {
    // All project items, so disambiguation sees the whole list. citeproc mutates the items it is
    // given, so it gets copies (unescapeText builds new objects).
    setItems(next: CslItem[]): void {
      items.clear();
      for (const item of next)
        items.set(item.id, unescapeText(style === 'mla-9' ? dropPublisherAuthor(item) : item) as CslItem);
      // citeproc keeps an item it already registered, even with new fields; emptying the registry first
      // makes it read every item again, so an edited source re-renders.
      engine.updateItems([]);
      engine.updateItems([...items.keys()]);
    },

    render(id: string, mode: Mode, locator?: Locator): Result<Rendered> {
      const item = items.get(id);
      if (!item) return err('C001', id);
      let html: string;
      let text: string;
      try {
        // citeproc turns the space before : ; ? ! into U+202F (French spacing) whatever the locale;
        // en-US keeps the plain space the source has.
        html = once(id, mode, 'quotato', locator).replace(/\u202f(?=[:;?!])/g, ' ');
        text = once(id, mode, 'text', locator).replace(/\u202f(?=[:;?!])/g, ' ');
      } catch (e) {
        return err('C002', String(e));
      }
      return ok(mode === 'entry' ? finish(item, html, text) : { html, text });
    },

    // The entries for `ids` in the style's order, as a bibliography prints them.
    list(ids: string[]): Result<Entry[]> {
      if (!ids.length) return ok([]);
      try {
        const include = ids.map((value) => ({ field: 'id', value }));
        const run = (format: 'quotato' | 'text') => {
          engine.setOutputFormat(format);
          const bib = engine.makeBibliography({ include });
          if (!bib) return [];
          return bib[1].map((e, i) => ({
            id: bib[0].entry_ids[i]?.[0] as string,
            out: e
              .replace(/^\s*<div class="csl-entry">|<\/div>\s*$/g, '')
              .trim()
              .replace(/\u202f(?=[:;?!])/g, ' '),
          }));
        };
        const text = new Map(run('text').map((e) => [e.id, e.out]));
        return ok(
          run('quotato').map(({ id, out }) => ({ id, ...finish(items.get(id) as CslItem, out, text.get(id) ?? '') })),
        );
      } catch (e) {
        return err('C002', String(e));
      }
    },
  };

  // MLA's entry rules citeproc can't express (postprocess.ts).
  function finish(item: CslItem, html: string, text: string): Rendered {
    if (style !== 'mla-9') return { html, text };
    const { publisher, URL } = item;
    if (typeof publisher === 'string') {
      html = shortenPress(html, escapeHtml(publisher));
      text = shortenPress(text, publisher);
    }
    if (typeof URL === 'string') {
      html = stripUrlScheme(html, escapeHtml(URL));
      text = stripUrlScheme(text, URL);
    }
    return { html, text };
  }
}
