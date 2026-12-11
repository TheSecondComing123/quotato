import type { CslItem, Project, Source } from '../model/types';
import { isbn13 } from '../sources/detect';
import { type Check, type CheckContext, type Finding, type Patch, run, type Snapshot } from './engine';
import { required } from './fields';

// The PoC's four checks (PRD R10). Student wording is in the app's strings.ts.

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

const DOI_URL = /^(?:https?:\/\/)?(?:dx\.)?doi\.org\//i;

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
    out.push(DOI_URL.test(u.trim()) ? `doi:${doiKey(u)}` : `url:${urlKey(u)}`);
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

export const CHECKS: Check[] = [Q001, Q002, Q003, Q009];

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

export const context = (project: Pick<Project, 'style' | 'nhd'>): CheckContext => ({
  style: project.style,
  required: (type) => required(type, project.style),
  knownPlatforms: new Set(PLATFORMS.map(words)),
  isNhd: !!project.nhd,
});

export const check = (snap: Snapshot): Finding[] => run(snap, CHECKS, context(snap.project));
