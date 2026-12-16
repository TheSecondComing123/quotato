// MLA steps CSL can't express (D16). The string steps take the value exactly as it appears in the
// output (html-escaped for html) and change only its last occurrence outside tags: MLA puts the
// publisher and URL after the title, and attributes such as href are never touched.
import type { CslItem, StyleId } from '../model/types';

// Before rendering: an organization author that is also the publisher is left out, so the entry and
// the in-text citation start with the title.
export function dropPublisherAuthor(item: CslItem): CslItem {
  const { author, publisher } = item;
  if (!Array.isArray(author) || typeof publisher !== 'string') return item;
  const same = (a: { literal?: unknown }) =>
    typeof a.literal === 'string' && a.literal.trim().toLowerCase() === publisher.trim().toLowerCase();
  const kept = author.filter((a) => !same(a));
  if (kept.length === author.length) return item;
  const { author: _, ...rest } = item;
  return kept.length ? { ...rest, author: kept } : rest;
}

// APA: an interview the student did is a personal communication, cited in text and left out of the reference list
//; an interview someone else did, broadcast or printed, is a source like any other.
export function personalInterview(item: CslItem): CslItem {
  const by = item.interviewer;
  const mine = Array.isArray(by) && by.some((n: { literal?: unknown }) => n.literal === 'author');
  return item.type === 'interview' && mine ? { ...item, type: 'personal_communication' } : item;
}

// A source APA leaves out of the reference list on purpose, so an empty entry for it is no fault.
export const inTextOnly = (style: StyleId, item: CslItem) =>
  style === 'apa-7' && personalInterview(item).type === 'personal_communication';

function replaceLastInText(out: string, find: string, replace: string): string {
  if (!find || find === replace) return out;
  const parts = out.split(/(<[^>]*>)/);
  for (let i = parts.length - 1; i >= 0; i -= 2) {
    const part = parts[i] as string;
    const at = part.lastIndexOf(find);
    if (at >= 0) {
      parts[i] = part.slice(0, at) + replace + part.slice(at + find.length);
      return parts.join('');
    }
  }
  return out;
}

// After rendering: university presses shorten (U of Chicago P, Oxford UP); MIT Press stays.
export function shortenPress(out: string, publisher: string): string {
  if (!/\bUniversity\b/i.test(publisher) || !/\bPress\b/i.test(publisher)) return out;
  const short = publisher
    .replace(/\bUniversity Press\b/i, 'UP')
    .replace(/\bUniversity\b/i, 'U')
    .replace(/\bPress\b/i, 'P');
  return replaceLastInText(out, publisher, short);
}

// After rendering: a plain URL loses its scheme. DOI links keep theirs.
export function stripUrlScheme(out: string, url: string): string {
  if (/^https?:\/\/(dx\.)?doi\.org\//i.test(url)) return out;
  return replaceLastInText(out, url, url.replace(/^https?:\/\//i, ''));
}
