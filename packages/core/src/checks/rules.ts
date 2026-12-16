import type { CslItem, Project, Source } from '../model/types';
import { inBibliography } from '../model/ydoc';
import { isbn13 } from '../sources/detect';
import { escapeText } from '../sources/sanitize';
import { type Check, type CheckContext, type Finding, type Patch, run, type Snapshot } from './engine';
import { required } from './fields';

// The first ten checks (PRD R10, plan V7). Student wording is in the app's strings.ts.

const present = (v: unknown) =>
  v !== undefined && v !== null && (typeof v !== 'string' || v.trim() !== '') && (!Array.isArray(v) || v.length > 0);

// Q001: a field the chosen style needs is missing (fields.ts).
const Q001: Check = {
  code: 'Q001',
  level: 'fix',
  scope: 'source',
  run(ctx, s) {
    return ctx
      .required(s.csl.type)
      .filter((n) => !n.fields.some((f) => present(s.csl[f])) && !n.unless?.(s.csl))
      .map((n) => ({ code: 'Q001', targetId: s.id, field: n.fields[0] as string }));
  },
};

// Q002: a quote with no page or other locator, from a source that has one to give (ui-plan, Sources that
// aren't PDFs): pages, or a running time. A web page, an image or an online article without page numbers
// (it has a URL or a DOI) has neither, and flagging its quotes would teach students to make pages up. An
// attached file has pages; a recorded interview has its length.
const PAGED = new Set([
  'book',
  'chapter',
  'entry-dictionary',
  'entry-encyclopedia',
  'paper-conference',
  'report',
  'thesis',
]);
const TIMED = new Set(['motion_picture', 'broadcast', 'song', 'speech']);
const hasLocator = (s: Source) =>
  PAGED.has(s.csl.type) ||
  TIMED.has(s.csl.type) ||
  present(s.csl.page) ||
  Object.keys(s.blobs).length > 0 ||
  (s.csl.type === 'interview' && present(s.csl.dimensions)) ||
  (s.csl.type.startsWith('article') && !present(s.csl.URL) && !present(s.csl.DOI));

const Q002: Check = {
  code: 'Q002',
  level: 'fix',
  scope: 'project',
  run(_, snap) {
    const located = new Set(snap.sources.filter(hasLocator).map((s) => s.id));
    return snap.notes
      .filter((n) => located.has(n.sourceId) && n.evidence?.quote.trim() && !n.evidence.locator?.value.trim())
      .map((n) => ({ code: 'Q002', targetId: n.id, field: 'locator' }));
  },
};

// Databases and platforms a student finds a work on (design: never the author or publisher). Matched
// on whole words from the start, so "Gale eBooks Library" matches "gale ebooks" while plain "Gale", the
// real publisher of its own reference books, doesn't.
export const PLATFORMS = [
  'academia.edu',
  'accessible archives',
  'ebsco',
  'ebscohost',
  'gale academic onefile',
  'gale ebooks',
  'gale in context',
  'gale onefile',
  'gale virtual reference library',
  'google books',
  'google scholar',
  'hathitrust',
  'internet archive',
  'jstor',
  'lexisnexis',
  'newspapers.com',
  'nexis uni',
  'project muse',
  'proquest',
  'pubmed',
  'researchgate',
  'sciencedirect',
  'science direct',
  'vimeo',
  'youtube',
];

const words = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

// The known platform a name belongs to ("JSTOR Daily" is JSTOR's), if any.
const platformOf = (ctx: CheckContext, name: string) => {
  const w = words(name);
  return [...ctx.knownPlatforms].find((p) => w === p || w.startsWith(`${p} `));
};
// Works a platform hosts for others; their platform is never their author or publisher.
const HOSTED = new Set(['motion_picture', 'broadcast', 'song']);

type Name = { family?: string; given?: string; literal?: string };
const nameText = (n: Name) => n.literal ?? [n.given, n.family].filter(Boolean).join(' ');

// Q003: a database or platform given as the author or publisher. A platform's page about itself (JSTOR's
// "About JSTOR" on the JSTOR site) is the exception. The fix moves it to `archive`, where the forms and the
// v1 goldens keep the database a work was found on: MLA prints it as the second container, Chicago after
// the entry (decision 0008).
const Q003: Check = {
  code: 'Q003',
  level: 'fix',
  scope: 'source',
  run(ctx, s) {
    const c = s.csl;
    const home =
      typeof c['container-title'] === 'string' && !HOSTED.has(c.type)
        ? platformOf(ctx, c['container-title'])
        : undefined;
    // A platform's own page may credit the platform; any other platform may not.
    const misplaced = (name: string) => {
      const p = platformOf(ctx, name);
      return !!p && p !== home;
    };
    const out: Finding[] = [];
    const toSource = (name: string): Patch[] =>
      present(c.archive) ? [] : [{ sourceId: s.id, variable: 'archive', value: name }];
    if (typeof c.publisher === 'string' && misplaced(c.publisher)) {
      out.push({
        code: 'Q003',
        targetId: s.id,
        field: 'publisher',
        detail: c.publisher,
        fix: [{ sourceId: s.id, variable: 'publisher', value: undefined }, ...toSource(c.publisher)],
      });
    }
    const authors = Array.isArray(c.author) ? (c.author as Name[]) : [];
    const platform = authors.find((a) => misplaced(nameText(a)));
    if (platform) {
      const rest = authors.filter((a) => !misplaced(nameText(a)));
      out.push({
        code: 'Q003',
        targetId: s.id,
        field: 'author',
        detail: nameText(platform),
        fix: [
          { sourceId: s.id, variable: 'author', value: rest.length ? rest : undefined },
          ...toSource(nameText(platform)),
        ],
      });
    }
    return out;
  },
};

// Q009: the same work listed twice: same DOI, a shared ISBN (10 and 13 compared), the same URL, or, for
// a typed source or a lookup of another edition, the same title by the same first author. The later
// source is flagged, pointing at the earlier one.
const Q009: Check = {
  code: 'Q009',
  level: 'fix',
  scope: 'project',
  run(_, snap) {
    const keyed = snap.sources.map((s) => ({ s, keys: keys(s) }));
    const out: Finding[] = [];
    keyed.forEach(({ s, keys: mine }, j) => {
      const earlier = keyed.slice(0, j).find(({ keys: theirs }) => mine.some((k) => theirs.includes(k)));
      if (earlier) out.push({ code: 'Q009', targetId: s.id, related: earlier.s.id });
    });
    return out;
  },
};

const DOI_URL = /^(?:https?:\/\/)?(?:dx\.|www\.)?doi\.org\//i;

function keys(s: Source): string[] {
  const c = s.csl;
  const out: string[] = [];
  for (const d of [s.ids.doi, c.DOI]) if (typeof d === 'string' && d.trim()) out.push(`doi:${doiKey(d)}`);
  const isbns = [...(s.ids.isbn ?? []), ...(typeof c.ISBN === 'string' ? c.ISBN.split(/[\s,;]+/) : [])];
  for (const i of isbns) {
    const k = isbn13(i.replace(/-/g, '').toUpperCase());
    if (k) out.push(`isbn:${k}`);
  }
  for (const u of [s.ids.url, c.URL]) {
    if (typeof u !== 'string' || !u.trim()) continue;
    // a resolver link is a DOI, and still a page: two of its links match as pages do
    if (DOI_URL.test(u.trim())) out.push(`doi:${doiKey(u)}`);
    out.push(`url:${urlKey(u)}`);
  }
  const title = typeof c.title === 'string' ? words(c.title) : '';
  if (title) out.push(`title:${title}|${firstAuthor(c)}`);
  return out;
}

const doiKey = (d: string) => d.trim().replace(DOI_URL, '').toLowerCase();

// Scheme, "www.", a trailing slash and the fragment don't change the page; case in the host doesn't either.
function urlKey(raw: string): string {
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
    return `${u.host.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${u.search}`;
  } catch {
    return raw.trim().toLowerCase();
  }
}

function firstAuthor(c: CslItem): string {
  const a = (Array.isArray(c.author) ? c.author : Array.isArray(c.editor) ? c.editor : [])[0] as Name | undefined;
  return a ? words(a.family ?? a.literal ?? '') : '';
}

// Q004: a quote that is someone else's words inside the source, with no speaker recorded, so its copy would
// credit the source's author (design, Indirect quotes). Inside means an opening quotation mark before it on its
// page with no closing mark between, and the next closing mark at or after its end (fixture q004.json).
const Q004: Check = {
  code: 'Q004',
  level: 'fix',
  scope: 'note',
  run(ctx, n) {
    const e = n.evidence;
    if (!e?.blob || n.speaker) return [];
    const page = e.selectors.find((x) => x.type === 'PageSelector');
    const ranges = e.selectors.flatMap((x) => (x.type === 'TextPositionSelector' ? [x] : []));
    const first = ranges[0];
    const last = ranges.at(-1);
    if (page?.type !== 'PageSelector' || !first || !last) return [];
    const text = ctx.pages[`${e.blob}:${page.extractor}:${page.page}`];
    return text !== undefined && quoted(text, first.start, last.end) ? [{ code: 'Q004', targetId: n.id }] : [];
  },
};

// The text layer's straight marks open after a space, a line end, a bracket or a dash, and close anywhere else.
// Single marks are left out: they're apostrophes as often as quotation marks.
function mark(t: string, i: number): 'open' | 'close' | undefined {
  const c = t[i];
  if (c === '“' || c === '„') return 'open';
  if (c === '”') return 'close';
  if (c !== '"') return undefined;
  return i === 0 || /[\s([{—–]/.test(t[i - 1] as string) ? 'open' : 'close';
}

function quoted(t: string, start: number, end: number): boolean {
  let before: 'open' | 'close' | undefined;
  for (let i = 0; i < start; i++) before = mark(t, i) ?? before;
  if (before !== 'open') return false;
  // The closing mark paired with that opening one, past any quotation opened and closed inside it; one inside
  // the passage ends the quotation before the passage does.
  let depth = 0;
  for (let i = start; i < t.length; i++) {
    const m = mark(t, i);
    if (m === 'open') depth++;
    else if (m === 'close' && depth-- === 0) return i >= end;
  }
  return false;
}

// Q005: a typed title in the wrong case for the style. MLA and Chicago set titles in title case themselves, so only
// what title case can't recover is flagged; a one-word title may be an acronym or meant that way. APA prints a title
// as stored and wants sentence case, so a typed title in title case is flagged too. The fix is a conversion the
// student confirms (VD7); for APA it carries the words a conversion lowercased that might be proper nouns, for the
// student to confirm one by one.
const Q005: Check = {
  code: 'Q005',
  level: 'suggest',
  scope: 'source',
  run(ctx, s) {
    return s.provenance.title === 'typed' ? wrongTitle('Q005', ctx, s) : [];
  },
};

// Q011: the same for a title that came from a lookup or an import, which Crossref and the catalogs set in title case.
// Q005's fixtures keep it to typed titles (VD7), and only APA minds a title in title case, so this is APA's alone.
const Q011: Check = {
  code: 'Q011',
  level: 'suggest',
  scope: 'source',
  run(ctx, s) {
    return ctx.style === 'apa-7' && s.provenance.title !== 'typed' ? wrongTitle('Q011', ctx, s) : [];
  },
};

function wrongTitle(code: 'Q005' | 'Q011', ctx: CheckContext, s: Source): Finding[] {
  const t = s.csl.title;
  if (typeof t !== 'string') return [];
  const apa = ctx.style === 'apa-7';
  const reason = wrongCase(t) ?? (apa && titleCased(t) ? 'title' : undefined);
  if (!reason || (code === 'Q011' && reason !== 'title')) return [];
  // A short title the form cut from the title (the part before its subtitle) follows the fixed title, as the
  // form's own edit makes it; one the student typed is theirs.
  const short = s.csl['title-short'];
  const fixed = apa ? sentenceCase(t) : titleCase(t);
  return [
    {
      code,
      targetId: s.id,
      field: 'title',
      reason,
      ...(apa && { detail: t, queue: properNouns(t) }),
      fix: [
        { sourceId: s.id, variable: 'title', value: fixed },
        ...(short !== undefined && short === cutAtColon(t)
          ? [{ sourceId: s.id, variable: 'title-short', value: cutAtColon(fixed) }]
          : []),
      ],
    },
  ];
}

const cutAtColon = (title: string) => (title.includes(': ') ? title.slice(0, title.indexOf(': ')) : undefined);

// MLA and Chicago keep articles, coordinating conjunctions and prepositions lowercase unless they start or end
// the title or follow a colon or a hyphen.
// Both styles lowercase a preposition whatever its length (MLA 9 1.2, CMOS 8.159).
const MINOR = new Set(
  [
    'a an the and but for nor or so yet as',
    'about above across after against along among around at before behind below beneath beside between beyond by',
    'down during except from in inside into like near of off on onto over past per since through to toward under',
    'until up upon via with within without',
  ]
    .join(' ')
    .split(' '),
);
// A stored title is CSL markup: its text escaped (&amp;) and maybe a tag (<i>). Only the words are read or recased;
// a nocase span is the student's own case, kept whole.
const MARKUP = /<span class="nocase">.*?<\/span>|<[^>]*>|&#?\w+;/g;
const TOKEN = /<span class="nocase">.*?<\/span>|<[^>]*>|&#?\w+;|[\p{L}\p{N}][\p{L}\p{N}'’]*/gu;
const isMarkup = (w: string) => w[0] === '<' || w[0] === '&';

function wrongCase(title: string): 'caps' | 'lower' | undefined {
  const text = title.replace(MARKUP, ' ');
  if (text.split(/[\s-]+/).filter((w) => /\p{L}/u.test(w)).length < 2) return undefined;
  return text === text.toUpperCase() ? 'caps' : text === text.toLowerCase() ? 'lower' : undefined;
}

export function titleCase(title: string): string {
  const words = [...title.matchAll(TOKEN)].filter((m) => !isMarkup(m[0]));
  return title.replace(TOKEN, (w: string, at: number) => {
    if (isMarkup(w)) return w;
    const lower = w.toLowerCase();
    const edge =
      at === words[0]?.index ||
      at === words.at(-1)?.index ||
      /(?:[:?!—]\s*|-)$/.test(title.slice(0, at).replace(MARKUP, ''));
    return MINOR.has(lower) && !edge ? lower : (lower[0] as string).toUpperCase() + lower.slice(1);
  });
}

// A word starts a sentence of the title when it is first, or follows a colon, a dash or a closing ? or !.
const starts = (title: string, at: number, first?: number) =>
  at === first || /[:?!—]\s*$/.test(title.slice(0, at).replace(MARKUP, ''));
// Words sentence case may keep as written: an acronym (two capitals or more), a lone capital (I, an initial).
const kept = (w: string) => w === w.toUpperCase() && /\p{L}/u.test(w) && (w.length === 1 || /\p{Lu}{2}/u.test(w));

// The words of a title, as TOKEN reads them, that a conversion to sentence case would lowercase and that might be
// proper nouns, as the title writes them: capitalized, not starting a sentence, not an acronym, not a word title case lowercases anyway.
// ponytail: this lists every candidate, never guesses which are names (VD7); a name list could rank them.
export function properNouns(title: string): string[] {
  const words = [...title.matchAll(TOKEN)].filter((m) => !isMarkup(m[0]));
  const all = title.replace(MARKUP, ' ') === title.replace(MARKUP, ' ').toUpperCase();
  const seen = new Map<string, string>();
  for (const m of words) {
    const w = m[0];
    const lower = w.toLowerCase();
    if (starts(title, m.index, words[0]?.index) || MINOR.has(lower) || (!all && kept(w))) continue;
    if (/^\p{Lu}/u.test(w) && !seen.has(lower))
      seen.set(lower, all ? (lower[0] as string).toUpperCase() + lower.slice(1) : w);
  }
  return [...seen.values()];
}

// A title in title case: nearly every main word capitalized. Counts the words sentence case would lowercase and
// needs three, so a short proper title ("The Bedford Boys") is the student's to decide.
function titleCased(title: string): boolean {
  const words = [...title.matchAll(TOKEN)].filter((m) => !isMarkup(m[0]) && /\p{L}/u.test(m[0]));
  const main = words.filter(
    (m) => !starts(title, m.index, words[0]?.index) && !MINOR.has(m[0].toLowerCase()) && !kept(m[0]),
  );
  return main.length >= 3 && main.filter((m) => /^\p{Lu}/u.test(m[0])).length >= main.length * 0.8;
}

// Sentence case: a capital on the first word and after a colon, acronyms and the words the student confirmed as
// proper nouns (`keep`, compared without case) as written; every other word lowercase.
export function sentenceCase(title: string, keep: Iterable<string> = []): string {
  const confirmed = new Set([...keep].map((w) => w.toLowerCase()));
  const words = [...title.matchAll(TOKEN)].filter((m) => !isMarkup(m[0]));
  const all = title.replace(MARKUP, ' ') === title.replace(MARKUP, ' ').toUpperCase();
  return title.replace(TOKEN, (w: string, at: number) => {
    if (isMarkup(w)) return w;
    const lower = w.toLowerCase();
    if (starts(title, at, words[0]?.index)) return (lower[0] as string).toUpperCase() + lower.slice(1);
    if (!all && kept(w)) return w;
    return confirmed.has(lower) ? (lower[0] as string).toUpperCase() + lower.slice(1) : lower;
  });
}

// The patch for a finding with a queue, once the student has ticked the proper nouns.
export function confirmedFix(f: Finding, keep: string[]): Patch[] {
  const title = sentenceCase(f.detail ?? '', keep);
  return (f.fix ?? []).map((p) =>
    p.variable === 'title'
      ? { ...p, value: title }
      : p.variable === 'title-short'
        ? { ...p, value: cutAtColon(title) }
        : p,
  );
}

// Q006: an author that doesn't look like one: a byline's "By", a person's name in capitals (initials aside), a
// web source crediting the website itself, or a site's account name. The first such author is flagged.
const WEB = new Set(['webpage', 'post', 'post-weblog']);
const ACCOUNTS = new Set(['admin', 'administrator', 'editor', 'editors', 'staff', 'webmaster']);
const shouted = (part?: string) => !!part && /\p{Lu}{2}/u.test(part) && part === part.toUpperCase();

const Q006: Check = {
  code: 'Q006',
  level: 'suggest',
  scope: 'source',
  run(_, s) {
    const c = s.csl;
    const site = WEB.has(c.type) && typeof c['container-title'] === 'string' ? words(c['container-title']) : undefined;
    for (const a of Array.isArray(c.author) ? (c.author as Name[]) : []) {
      const name = nameText(a);
      const reason = /^by\s/i.test(name)
        ? 'by'
        : shouted(a.family) || shouted(a.given)
          ? 'caps'
          : words(name) === site
            ? 'site'
            : ACCOUNTS.has(words(name))
              ? 'account'
              : undefined;
      if (reason) return [{ code: 'Q006', targetId: s.id, field: 'author', detail: name, reason }];
    }
    return [];
  },
};

// Q007: a web source with no date at all: neither when it was posted nor when the student looked at it.
const Q007: Check = {
  code: 'Q007',
  level: 'suggest',
  scope: 'source',
  run(_, s) {
    const c = s.csl;
    return WEB.has(c.type) && !present(c.issued) && !present(c.accessed)
      ? [{ code: 'Q007', targetId: s.id, field: 'issued' }]
      : [];
  },
};

// Q008: a publisher's link with a DOI in it, and no DOI given: both styles want the DOI. The fix adds it, and
// the styles print it in place of the link. The link is read decoded (a DOI's slash may come as %2F). A DOI
// with a second slash can't be told from the path after it (oxfordre's links), nor one ending in a file's
// extension from the file (Springer's .pdf links), so those are flagged with no fix.
const DOI_IN = /\b10\.\d{4,9}\/[^\s?#&]+/;

function doiIn(url: string): string | undefined {
  // Found in the link as written (an encoded slash read as one), then decoded, so an encoded & or ? stays the DOI's.
  let doi = DOI_IN.exec(url.replace(/%2f/gi, '/'))?.[0];
  try {
    doi = doi && decodeURIComponent(doi);
  } catch {}
  // Trailing punctuation is the sentence's or the path's, and a closing bracket only when it has no opening one.
  while (doi) {
    const next = doi.replace(/[/.,;]+$/, '');
    const unopened = next.endsWith(')') && next.split('(').length < next.split(')').length;
    if (next === doi && !unopened) return doi;
    doi = unopened ? next.slice(0, -1) : next;
  }
  return undefined;
}

const Q008: Check = {
  code: 'Q008',
  level: 'suggest',
  scope: 'source',
  run(_, s) {
    const u = s.csl.URL;
    if (typeof u !== 'string' || present(s.csl.DOI) || s.ids.doi || DOI_URL.test(u.trim())) return [];
    const found = doiIn(u.trim());
    if (!found) return [];
    const plain = found.split('/').length === 2 && !/\.(?:pdf|html?|epub|xml)$/i.test(found);
    return [
      {
        code: 'Q008',
        targetId: s.id,
        field: 'URL',
        // stored as the form stores a typed DOI: escaped for CSL
        ...(plain && { detail: found, fix: [{ sourceId: s.id, variable: 'DOI', value: escapeText(found) }] }),
      },
    ];
  },
};

// Q010: in an NHD project, a source not marked primary or secondary. An item takes its collection's role while the
// list leaves it out for its collection (inBibliography); listed on its own again, it needs its own.
const Q010: Check = {
  code: 'Q010',
  level: 'fix',
  scope: 'project',
  run(ctx, snap) {
    if (!ctx.isNhd) return [];
    return inBibliography(snap.sources)
      .filter((s) => !s.role)
      .map((s) => ({ code: 'Q010', targetId: s.id }));
  },
};

export const CHECKS: Check[] = [Q001, Q002, Q003, Q004, Q005, Q006, Q007, Q008, Q009, Q010, Q011];
// Suggest-level findings stay hidden until the student asks for the full check (plan V7).
export const SUGGEST = new Set(CHECKS.filter((c) => c.level === 'suggest').map((c) => c.code));

// Plan V3: a lookup or an import never offers a platform as the author or publisher; Q003's fix is
// applied on the way in.
export function withoutPlatforms<T extends Omit<CslItem, 'id'>>(csl: T): T {
  const fix = (Q003 as Extract<Check, { scope: 'source' }>)
    .run(context({ style: 'mla-9' } as Project), { id: '', csl } as unknown as Source)
    .flatMap((f) => f.fix ?? []);
  const out: Record<string, unknown> = { ...csl };
  for (const p of fix) {
    if (p.value === undefined) delete out[p.variable];
    else out[p.variable] = p.value;
  }
  return out as T;
}

export const context = (project: Pick<Project, 'style' | 'nhd'>, pages: Record<string, string> = {}): CheckContext => ({
  style: project.style,
  required: (type) => required(type, project.style),
  knownPlatforms: new Set(PLATFORMS.map(words)),
  isNhd: !!project.nhd,
  pages,
});

export const check = (snap: Snapshot): Finding[] => run(snap, CHECKS, context(snap.project, snap.pages));
