/// <reference path="./citeproc.d.ts" />
import CSL from 'citeproc';
import { err, ok, type Result } from '../errors';
import type { CslItem, Note, StyleId } from '../model/types';
import apa from './gen/apa-7.json';
import chicago from './gen/chicago-17-notes.json';
import enUS from './gen/en-US.json';
import mla from './gen/mla-9.json';
import { dropPublisherAuthor, personalInterview, shortenPress, stripUrlScheme } from './postprocess';

export type Mode = 'entry' | 'intext' | 'bibliography' | 'noteFull' | 'noteShort';
export type Locator = { label: string; value: string };
export type Rendered = { html: string; text: string };
export type Entry = Rendered & { id: string };
export type Speaker = NonNullable<Note['speaker']>;

const styles: Record<StyleId, unknown> = { 'mla-9': mla, 'chicago-17-notes': chicago, 'apa-7': apa };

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

// citeproc keeps the ambiguous cites it has seen in plain objects keyed by the cite's text, so a cite that reads
// "constructor" or "toString" hits Object's own properties and throws. A leading space makes no key an inherited one.
const ambiguousCite = CSL.getAmbiguousCite;
CSL.getAmbiguousCite = function (this: unknown, ...args: unknown[]) {
  return ` ${ambiguousCite.apply(this, args)}`;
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

type Citer = {
  setItems(next: CslItem[]): void;
  render(id: string, mode: Mode, locator?: Locator, speaker?: Speaker): Result<Rendered>;
  list(ids: string[]): Result<Entry[]>;
};

// The original's note, rendered without the note's closing period, leads into "quoted in" with a comma, inside the
// quotation marks. An abbreviation keeps its own period: "n.d., quoted in". A title's ? or ! takes the comma's place.
const lead = (s: string) => (/[?!]”?$/.test(s) ? s : s.endsWith('”') ? `${s.slice(0, -1)},”` : `${s},`);

type Node = { name: string; attrs?: Record<string, string>; children?: Node[] };
// The style with its citation layout's suffix (the note's period) dropped.
function unended(style: Node) {
  const layout = style.children?.find((c) => c.name === 'citation')?.children?.find((c) => c.name === 'layout');
  delete layout?.attrs?.suffix;
  return style;
}

export function createCiter(style: StyleId, stub = false): Citer {
  let originals: Citer | undefined;
  const items = new Map<string, CslItem>();
  const engine = new CSL.Engine(
    { retrieveLocale: () => structuredClone(enUS), retrieveItem: (id) => items.get(id) },
    stub ? unended(structuredClone(styles[style]) as Node) : structuredClone(styles[style]),
    'en-US',
    true,
  );

  function once(id: string, mode: Mode, format: 'quotato' | 'text', locator?: Locator, prefix?: string): string {
    engine.setOutputFormat(format);
    if (mode === 'entry' || mode === 'bibliography') {
      const bib = engine.makeBibliography({ select: [{ field: 'id', value: id }] });
      return (bib ? (bib[1][0] ?? '') : '').replace(/^\s*<div class="csl-entry">|<\/div>\s*$/g, '').trim();
    }
    // Explicit positions: full = first, short = subsequent, never ibid.
    const cite = { id, position: mode === 'noteShort' ? 1 : 0, ...(prefix && { prefix }) };
    return engine.makeCitationCluster([locator ? { ...cite, locator: locator.value, label: locator.label } : cite]);
  }

  return {
    // All project items, so disambiguation sees the whole list. citeproc mutates the items it is
    // given, so it gets copies (unescapeText builds new objects).
    setItems(next: CslItem[]): void {
      items.clear();
      for (const item of next) {
        const read = style === 'mla-9' ? dropPublisherAuthor(item) : style === 'apa-7' ? personalInterview(item) : item;
        // An older stored item may hold a number (volume: 3), which citeproc throws on; ingest now stores strings.
        const text = Object.entries(unescapeText(read) as CslItem).map(([k, v]) => [
          k,
          typeof v === 'number' ? String(v) : v,
        ]);
        items.set(item.id, Object.fromEntries(text) as CslItem);
      }
      // citeproc keeps an item it already registered, even with new fields; emptying the registry first
      // makes it read every item again, so an edited source re-renders.
      engine.updateItems([]);
      engine.updateItems([...items.keys()]);
    },

    // `speaker`: the quote is someone else's, quoted in this source (plan V6, golden/copy.json). MLA names them in
    // the parenthetical; Chicago cites the original from the note's stub, then "quoted in" and the source's note.
    render(id: string, mode: Mode, locator?: Locator, speaker?: Speaker): Result<Rendered> {
      const item = items.get(id);
      if (!item) return err('C001', id);
      // A personal communication has no page to give.
      if (item.type === 'personal_communication') locator = undefined;
      let prefix: string | undefined;
      if (speaker && mode === 'intext') {
        if (style === 'apa-7') prefix = `${citedOriginal(speaker)}, as cited in `;
        else prefix = `${unescapeText(speaker.name)} qtd. in `;
      }
      let html: string;
      let text: string;
      try {
        // citeproc turns the space before : ; ? ! into U+202F (French spacing) whatever the locale;
        // en-US keeps the plain space the source has.
        html = once(id, mode, 'quotato', locator, prefix).replace(/\u202f(?=[:;?!])/g, ' ');
        text = once(id, mode, 'text', locator, prefix).replace(/\u202f(?=[:;?!])/g, ' ');
      } catch (e) {
        return err('C002', String(e));
      }
      if (speaker && (mode === 'noteFull' || mode === 'noteShort')) {
        const o = original(speaker, mode);
        if (!o.ok) return o;
        return ok({ html: `${lead(o.value.html)} quoted in ${html}`, text: `${lead(o.value.text)} quoted in ${text}` });
      }
      return ok(mode === 'entry' ? finish(item, html, text) : { html, text });
    },

    // The entries for `ids` in the style's order, as a bibliography prints them.
    list(ids: string[]): Result<Entry[]> {
      if (!ids.length) return ok([]);
      try {
        let include = ids.map((value) => ({ field: 'id', value }));
        // citeproc leaves an entry the style prints nothing for out of the list but keeps its id in entry_ids, which
        // would put every later entry under the wrong id; ask again with only the sources that print.
        engine.setOutputFormat('text');
        const first = engine.makeBibliography({ include });
        if (first && first[1].length !== first[0].entry_ids.length)
          include = include.filter(({ value }) => {
            const one = engine.makeBibliography({ select: [{ field: 'id', value }] });
            return !!one && one[1].length > 0;
          });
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

  // APA names the original as its in-text citation does, author and year, before "as cited in": the year only when
  // the stub has one. Its author is the stub's, else the speaker's last name.
  function citedOriginal(speaker: Speaker): string {
    const o = speaker.original;
    const family = (o?.author[0] as { family?: string } | undefined)?.family;
    if (!o?.author.length || o.issued === undefined)
      return (
        unescapeText(
          family ??
            speaker.name
              .trim()
              .split(/\s+/)
              .filter((w) => !/^(?:jr|sr|ii|iii|iv)\.?,?$/i.test(w))
              .pop() ??
            '',
        ) as string
      )
        .trim()
        .replace(/,$/, '');
    originals ??= createCiter(style, true);
    originals.setItems([{ id: 'original', type: 'document', author: o.author, issued: o.issued } as CslItem]);
    const r = originals.render('original', 'intext');
    return r.ok ? r.value.text.replace(/^\(|\)$/g, '') : '';
  }

  // The original's citation, from the stub alone and in an engine of its own, so it never disambiguates against the
  // project's sources. A stub that names only the person cites the person.
  function original(speaker: Speaker, mode: 'noteFull' | 'noteShort'): Result<Rendered> {
    const o = speaker.original;
    if (!o?.title && !o?.issued) {
      const family = (o?.author[0] as { family?: string } | undefined)?.family;
      const name = unescapeText(mode === 'noteShort' && family ? family : speaker.name) as string;
      return ok({ html: escapeHtml(name), text: name });
    }
    originals ??= createCiter(style, true);
    originals.setItems([
      {
        id: 'original',
        type: 'document',
        author: o.author,
        ...(o.title && { title: o.title }),
        ...(o.issued !== undefined && { issued: o.issued }),
      } as CslItem,
    ]);
    return originals.render('original', mode);
  }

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
