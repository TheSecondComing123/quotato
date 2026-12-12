import { plugins } from '@citation-js/core';
import '@citation-js/plugin-ris';
import type { CslItem } from '../model/types';
import { listCopy, type Section } from './list';

// Plan V6 Export: standard formats outlive the app. Loaded on demand, since citation-js is large.

// Items as stored hold sanitized strings: markup as tags, a literal & < > as entities (R4). Every string in an item.
const strings = (v: unknown, f: (s: string) => string): unknown =>
  typeof v === 'string'
    ? f(v)
    : Array.isArray(v)
      ? v.map((x) => strings(x, f))
      : v && typeof v === 'object'
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, strings(x, f)]))
        : v;

// CSL-JSON is plain text with citeproc's markup (<i>) kept. A literal < that would read as a tag stays &lt;, and a
// literal & that would spell an entity stays &amp;, so a title about "<body>" or "&copy;" comes back as itself.
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>' };
export const cslJson = (items: CslItem[]) =>
  `${JSON.stringify(
    strings(items, (s) =>
      s.replace(/&(amp|lt|gt);/g, (m, e: string, at: number) =>
        (e === 'lt' && /^\/?[a-z]/i.test(s.slice(at + 4))) ||
        (e === 'amp' && /^(#\d+|#x[0-9a-f]+|[a-z]+);/i.test(s.slice(at + 5)))
          ? m
          : (ENTITIES[e] as string),
      ),
    ),
    null,
    2,
  )}\n`;

// RIS has no markup: tags go, then the entities.
export const ris = (items: CslItem[]) =>
  `${plugins.output.format('ris', strings(items, (s) => s.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt);/g, (_, e: string) => ENTITIES[e] as string)) as Parameters<typeof plugins.output.format>[1]) as string}\n`;

// The paste's HTML as a file Word or a browser opens.
export function htmlFile(title: string, sections: Section[]) {
  const body = listCopy(title, sections).html.replace('<meta charset="utf-8">', '');
  const t = title.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>${t}</title></head><body>${body}</body></html>\n`;
}

// RTF for Word: the same list, italics and the rest of citeproc's styling as RTF groups, the hanging indent as
// \li720\fi-720 (half an inch). `html` is purified: these tags, spans with one class, entities for & < >.
const OPEN: Record<string, string> = { i: '\\i', b: '\\b', sup: '\\super', sub: '\\sub' };
const SPAN: Record<string, string> = {
  'csl-roman': '\\i0',
  'csl-small-caps': '\\scaps',
  'csl-no-small-caps': '\\scaps0',
  'csl-no-bold': '\\b0',
  'csl-underline': '\\ul',
  'csl-no-underline': '\\ulnone',
  'csl-baseline': '\\nosupersub',
};
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
    e[0] === '#'
      ? String.fromCharCode(Number(e[1] === 'x' || e[1] === 'X' ? `0${e.slice(1)}` : e.slice(1)))
      : (ENTITY[e] ?? m),
  );
// Every UTF-16 unit past ASCII as \uN, signed, with ? for readers without Unicode.
const text = (s: string) =>
  s.replace(/[\\{}]|[^\x20-\x7e]/g, (c) => {
    if (c === '\\' || c === '{' || c === '}') return `\\${c}`;
    const n = c.charCodeAt(0);
    return `\\u${n > 32767 ? n - 65536 : n}?`;
  });
export const rtfRuns = (html: string) =>
  html.replace(
    /<(\/?)([a-z]+)(?: class="([^"]*)")?>|([^<]+)/g,
    (_, close: string, tag: string, cls: string, run: string) => {
      if (run !== undefined) return text(decode(run));
      if (close) return '}';
      const word = tag === 'span' ? SPAN[cls] : OPEN[tag];
      return word ? `{${word} ` : '{';
    },
  );

export function rtf(title: string, sections: Section[]) {
  const out = [
    '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0\\froman Times New Roman;}}\\f0\\fs24',
    `\\pard\\qc ${text(title)}\\par`,
  ];
  for (const s of sections) {
    if (s.heading) out.push(`\\pard{\\b ${text(s.heading)}}\\par`);
    for (const e of s.entries) {
      out.push(`\\pard\\li720\\fi-720 ${rtfRuns(e.html)}\\par`);
      if (e.annotation) out.push(`\\pard\\li720 ${text(e.annotation)}\\par`);
    }
  }
  return `${out.join('\n')}\n}\n`;
}
