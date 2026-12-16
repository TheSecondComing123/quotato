// An ISBN keeps the form the student pasted (10 or 13 digits): it is looked up and stored as given.
// Compare ISBNs with isbn13(). A URL is stored without its fragment, which never reaches the server.
export type Identifier =
  | { kind: 'doi'; value: string }
  | { kind: 'isbn'; value: string }
  | { kind: 'url'; value: string };

const DOI = /\b10\.\d{4,9}(?:\/|%2F)\S+/i;
const TRAILING = /[.,;:!?'"]$/;
const CLOSERS: Record<string, string> = { ')': '(', ']': '[', '}': '{', '>': '<' };

export function detect(text: string): Identifier | null {
  const doi = findDoi(text);
  if (doi) return { kind: 'doi', value: doi };
  // Before ISBNs: a page's numeric id can pass an ISBN checksum.
  const url = findUrl(text);
  if (url) return { kind: 'url', value: url };
  const isbn = findIsbn(text);
  return isbn ? { kind: 'isbn', value: isbn } : null;
}

function findDoi(text: string): string | null {
  let doi = text.match(DOI)?.[0];
  if (!doi) return null;
  // A link's DOI ends at its query, the next query value or its fragment, and is percent-encoded: read as Q008
  // reads it, so an encoded & or ? stays the DOI's and a paste finds the source Q008's fix gave this DOI.
  const link = text.includes('://');
  if (link) doi = doi.replace(/[?#&].*$/, '');
  if (link || /%2F/i.test(doi)) {
    try {
      doi = decodeURIComponent(doi);
    } catch {}
  }
  // Strip sentence punctuation, and closing brackets only when the DOI doesn't open them itself. Counted
  // once and kept as characters come off: a recount per character is quadratic in a run of ")".
  const seen = new Map<string, number>();
  for (const c of doi) seen.set(c, (seen.get(c) ?? 0) + 1);
  const has = (c: string) => seen.get(c) ?? 0;
  for (;;) {
    const last = doi.at(-1) ?? '';
    const opener = CLOSERS[last];
    if (!(TRAILING.test(last) || (opener && has(opener) < has(last)))) break;
    doi = doi.slice(0, -1);
    seen.set(last, has(last) - 1);
  }
  return /^10\.\d{4,9}\/.+/.test(doi) ? doi : null;
}

// One web address and nothing else, as copied from the address bar. One with a user or password in it isn't
// taken: it would be stored and sent to /meta.
function findUrl(text: string): string | null {
  const t = text.trim();
  if (!/^https?:\/\/\S+$/i.test(t)) return null;
  try {
    const u = new URL(t);
    if (!u.hostname.includes('.') || u.username || u.password) return null;
    u.hash = '';
    return u.href;
  } catch {
    return null;
  }
}

// The ISBN box reads only ISBNs, even out of a pasted link.
export function findIsbn(text: string): string | null {
  for (const run of text.match(/[0-9Xx](?:[ -]?[0-9Xx])*/g) ?? []) {
    // A run can swallow a neighbouring number ("0226309959 2nd", "ISBN-13 978 0 374 50001 6"), so also try each
    // stretch of its space-separated parts, longest first. No ISBN has over 13 digits, which also bounds the work.
    const parts = run.split(' ').map((p) => p.replace(/-/g, '').toUpperCase());
    for (let from = 0; from < parts.length; from++) {
      const stretches: string[] = [];
      let digits = '';
      for (let to = from; to < parts.length && digits.length <= 13; to++) {
        digits += parts[to];
        stretches.push(digits);
      }
      for (const stretch of stretches.reverse()) if (isbn13(stretch)) return stretch;
    }
  }
  return null;
}

export function isbn13(s: string): string | null {
  if (/^\d{9}[\dX]$/.test(s)) {
    let sum = 0;
    for (let i = 0; i < 10; i++) sum += (10 - i) * (s[i] === 'X' ? 10 : Number(s[i]));
    if (sum % 11 !== 0) return null;
    const body = `978${s.slice(0, 9)}`;
    return body + check13(body);
  }
  if (/^97[89]\d{10}$/.test(s)) return check13(s.slice(0, 12)) === s[12] ? s : null;
  return null;
}

function check13(first12: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 ? 3 : 1);
  return String((10 - (sum % 10)) % 10);
}
