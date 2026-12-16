import { uuidv7 } from '@quotato/core/model/id';
import type { CslItem, ID, Note, Origin, StyleId } from '@quotato/core/model/types';
import {
  addBlobRef,
  climb,
  createNote,
  createProject,
  createQuestion,
  createSource,
  fileNote,
  type NewNote,
  setAnnotation,
  setNhd,
  setPrimaryQuestion,
  setSourceFields,
  setSpeaker,
  tombstone,
} from '@quotato/core/model/ydoc';
import * as Y from 'yjs';
import passages from '../../../../../packages/fixtures/passages.json';
import { writeDoc } from '../backup.ts';
import { forgetFiles, putBlob } from '../storage/files.ts';
import { askPersist } from '../storage/project.svelte.ts';
import { COURT_CASES, HISTORY, type Name, PEOPLE, type Pool, SCIENCE } from './seed-data.ts';

// Dev seed for /dev/seed: several projects built with the model's own functions, the way lib/sample.ts builds the
// sample. Fixed seeds, so every run builds the same data; each run makes new ids, so a second run adds a second set.
// The route is gated on import.meta.env.DEV and nothing else imports this file, so it never reaches a build.
export const RUNS_KEY = 'quotato:dev-seed-runs';

const PDFS = import.meta.glob('../../../../../packages/fixtures/pdfs/*.pdf', {
  query: '?url',
  import: 'default',
  eager: true,
}) as Record<string, string>;
const pdfUrl = (file: string) => Object.entries(PDFS).find(([k]) => k.endsWith(`/${file}`))?.[1] as string;

type Rng = () => number;
// mulberry32: small, fixed, and the same on every run.
function rngOf(seed: number): Rng {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(r: Rng, xs: readonly T[]) => xs[Math.floor(r() * xs.length)] as T;
const between = (r: Rng, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const date = (year: number, r: Rng) => ({ 'date-parts': [[year, between(r, 1, 12), between(r, 1, 28)]] });

type Kind =
  | 'book'
  | 'article-journal'
  | 'article-newspaper'
  | 'article-magazine'
  | 'webpage'
  | 'legal_case'
  | 'interview'
  | 'personal_communication'
  | 'document'
  | 'speech'
  | 'graphic'
  | 'map';
// Court cases, interviews, letters and the like are what the student reads as evidence; the rest is about it.
const PRIMARY = new Set<Kind>([
  'legal_case',
  'interview',
  'personal_communication',
  'document',
  'speech',
  'graphic',
  'map',
]);

type Made = { csl: Omit<CslItem, 'id'>; role: 'primary' | 'secondary' };
const people = (r: Rng, n: number): Name[] => Array.from({ length: n }, () => pick(r, PEOPLE));

function make(kind: Kind, r: Rng, p: Pool, i: number): Made {
  const secondary = !PRIMARY.has(kind) && kind !== 'article-newspaper';
  const [lo, hi] = secondary ? p.years.secondary : p.years.primary;
  const year = between(r, lo, hi);
  const title = `${pick(r, p.head)}: ${pick(r, p.tail)}`;
  const by = people(r, between(r, 1, 3));
  const role = secondary ? 'secondary' : 'primary';
  const issued = { 'date-parts': [[year]] };
  const csl: Record<string, unknown> = { type: kind };
  Object.assign(
    csl,
    {
      book: { author: by, title, publisher: pick(r, p.presses), 'publisher-place': pick(r, p.places), issued },
      'article-journal': {
        author: by,
        title,
        'container-title': pick(r, p.journals),
        volume: String(between(r, 3, 120)),
        issue: String(between(r, 1, 4)),
        page: `${between(r, 1, 400)}-${between(r, 401, 460)}`,
        issued,
      },
      'article-newspaper': {
        ...(r() < 0.5 && { author: by.slice(0, 1) }),
        title: pick(r, p.headlines),
        'container-title': pick(r, p.papers),
        page: String(between(r, 1, 12)),
        issued: date(year, r),
      },
      'article-magazine': {
        author: by.slice(0, 1),
        title,
        'container-title': pick(r, p.papers),
        issued: date(year, r),
      },
      webpage: {
        title,
        'container-title': pick(r, p.sites),
        URL: `https://archive.example.org/${i}/${title.toLowerCase().replace(/\W+/g, '-').slice(0, 40)}`,
        accessed: { 'date-parts': [[2026, 12, between(r, 1, 15)]] },
        ...(r() < 0.7 && { issued: date(year, r) }),
      },
      interview: { author: by.slice(0, 1), 'container-title': 'Oral history collection', issued: date(year, r) },
      personal_communication: {
        author: by.slice(0, 1),
        title: `Letter to ${pick(r, PEOPLE).family}`,
        issued: date(year, r),
      },
      document: {
        author: [
          {
            literal: pick(r, [
              'Executive committee',
              'Conference delegates',
              'The secretary’s office',
              'Board of directors',
            ]),
          },
        ],
        title: `${pick(r, ['Resolutions', 'Minutes', 'Declaration of principles', 'Annual report', 'Call to the conference'])} of ${year}`,
        issued,
        archive: 'Manuscript division',
      },
      speech: {
        author: by.slice(0, 1),
        title: `Address on ${pick(r, p.what)}`,
        'event-title': 'Annual meeting',
        issued: date(year, r),
      },
      graphic: { author: by.slice(0, 1), title: `Photograph: ${pick(r, p.head)}`, medium: 'Photograph', issued },
      map: { author: [{ literal: 'Survey office' }], title: `Map of ${pick(r, p.places)}`, scale: '1:63,360', issued },
    }[kind as Exclude<Kind, 'legal_case'>] ?? {},
  );
  return { csl: csl as Omit<CslItem, 'id'>, role };
}

const sentence = (r: Rng, p: Pool) => `${pick(r, p.who)} ${pick(r, p.did)} ${pick(r, p.what)} ${pick(r, p.when)}`;
const quoteOf = (r: Rng, p: Pool) => Array.from({ length: between(r, 1, 3) }, () => sentence(r, p)).join(' ');

const LABELS = ['page', 'page', 'page', 'column', 'paragraph', 'section'] as const;

type Pdf = { file: string; source: Omit<CslItem, 'id'>; notes: number };
export type Spec = {
  seed: number;
  title: string;
  style: StyleId;
  nhd?: { category: 'paper'; requiredTerms: string[] };
  pool: Pool;
  topic: string;
  questions: string[];
  // How many sources of each kind, apart from the PDFs, and how many notes in all.
  kinds: Partial<Record<Kind, number>>;
  notes: number;
  unsorted: number;
  pdfs: Pdf[];
  thesis?: { claim: string; reasons: string[]; significance: string };
  // A kind's likeliest questions, as indexes into `questions`.
  affinity: Partial<Record<Kind, number[]>>;
};

const from = (csl: object, origin: Origin) => Object.fromEntries(Object.keys(csl).map((k) => [k, origin]));

async function addSource(doc: Y.Doc, projectId: ID, made: Made, ann: string, file?: string) {
  const origin: Origin = made.csl.DOI ? 'crossref' : 'typed';
  const id = createSource(doc, { csl: made.csl, provenance: from(made.csl, origin) });
  setSourceFields(doc, id, { role: made.role });
  setAnnotation(doc, id, ann);
  if (!file) return { id };
  const bytes = await (await fetch(pdfUrl(file))).arrayBuffer();
  const ref = await putBlob(projectId, bytes, 'application/pdf', file);
  addBlobRef(doc, id, ref);
  return { id, blob: ref.sha256 };
}

type Pending = { sourceId: ID; question: ID | undefined; init: NewNote };

// Builds one project from a spec. Files go in before the document that refers to them, as sample.ts does.
async function compose(spec: Spec): Promise<{ id: ID; doc: Y.Doc }> {
  const r = rngOf(spec.seed);
  const id = uuidv7();
  const doc = new Y.Doc();
  const p = spec.pool;
  createProject(doc, { id, title: spec.title, style: spec.style });
  if (spec.nhd) setNhd(doc, spec.nhd);
  climb(doc, { kind: 'topic', text: spec.topic });
  const q = spec.questions.map((text) => createQuestion(doc, text));

  const ofKind: { id: ID; kind: Kind }[] = [];
  const pending: Pending[] = [];
  const questionFor = (kind: Kind) => {
    const likely = spec.affinity[kind];
    const i = likely && r() < 0.7 ? pick(r, likely) : between(r, 0, q.length - 1);
    return q[i];
  };

  for (const pdf of spec.pdfs) {
    const made = {
      csl: pdf.source,
      role: PRIMARY.has(pdf.source.type as Kind) ? ('primary' as const) : ('secondary' as const),
    };
    const { id: sourceId, blob } = await addSource(doc, id, made, pick(r, p.annotations), pdf.file);
    const mine = passages.passages.filter((x) => x.pdf === pdf.file).slice(0, pdf.notes);
    for (const x of mine) {
      const evidence = {
        quote: x.quote,
        selectors: [],
        locator: { label: 'page' as const, value: String(x.page) },
        ...(blob && { blob }),
      };
      pending.push({ sourceId, question: questionFor(pdf.source.type as Kind), init: { sourceId, evidence } });
    }
  }

  let n = 0;
  for (const [kind, count] of Object.entries(spec.kinds) as [Kind, number][]) {
    for (let k = 0; k < count; k++, n++) {
      const made: Made =
        kind === 'legal_case'
          ? (() => {
              const [name, volume, page, year] = COURT_CASES[k % COURT_CASES.length] as (typeof COURT_CASES)[number];
              return {
                csl: {
                  type: kind,
                  title: name,
                  'container-title': 'U.S.',
                  volume,
                  page,
                  issued: { 'date-parts': [[year]] },
                },
                role: 'primary' as const,
              };
            })()
          : make(kind, r, p, n);
      if (kind === 'article-journal' && r() < 0.4) made.csl.DOI = `10.1000/seed.${spec.seed}.${n}`;
      const { id: sourceId } = await addSource(doc, id, made, pick(r, p.annotations));
      ofKind.push({ id: sourceId, kind });
    }
  }

  // The rest of the notes go to sources at random, some sources getting many and some none.
  while (pending.length < spec.notes && ofKind.length) {
    const s = ofKind[Math.floor(r() * r() * ofKind.length)] as (typeof ofKind)[number];
    const label = pick(r, LABELS);
    const evidence: Note['evidence'] | undefined =
      r() < 0.8
        ? { quote: quoteOf(r, p), selectors: [], locator: { label, value: String(between(r, 1, 320)) } }
        : undefined;
    const thinking =
      !evidence || r() < 0.5
        ? { kind: pick(r, ['paraphrase', 'idea'] as const), text: pick(r, p.thinking), blind: r() < 0.1 }
        : undefined;
    pending.push({
      sourceId: s.id,
      question: questionFor(s.kind),
      init: { sourceId: s.id, ...(evidence && { evidence }), ...(thinking && { thinking }) },
    });
  }

  // Unsorted ones are taken from across the list, not from the end.
  const keep = new Set(
    Array.from({ length: spec.unsorted }, (_, i) => Math.floor((i * pending.length) / spec.unsorted)),
  );
  pending.forEach((x, i) => {
    const noteId = createNote(doc, x.init);
    if (keep.has(i) || !x.question) return;
    fileNote(doc, noteId, x.question);
    if (r() < 0.12) {
      const other = pick(
        r,
        q.filter((o) => o !== x.question),
      );
      fileNote(doc, noteId, other);
      if (r() < 0.5) setPrimaryQuestion(doc, noteId, other);
    }
  });

  if (spec.thesis) climb(doc, { kind: 'thesis', ...spec.thesis, final: false });
  return { id, doc };
}

async function save(id: ID, doc: Y.Doc) {
  try {
    await writeDoc(id, doc);
  } catch (e) {
    await forgetFiles(id).catch(() => undefined);
    throw e;
  }
}

export type Seeded = { id: ID; title: string; sources: number; notes: number; questions: number };

const NIAGARA: Spec = {
  seed: 1905,
  title: 'The Niagara Movement and the founding of the NAACP',
  style: 'chicago-17-notes',
  nhd: { category: 'paper', requiredTerms: ['revolution', 'reaction', 'reform'] },
  pool: HISTORY,
  topic:
    'How a small meeting of Black leaders at Niagara Falls in 1905 became the NAACP, and what that changed about how Americans fought for civil rights.',
  questions: [
    'Why did Du Bois break with Booker T. Washington’s approach to Black education and politics?',
    'What did the Niagara Movement demand in 1905, and how did it organize?',
    'How did the riot in Springfield in 1908 push white reformers to act?',
    'Who chose the NAACP’s early legal strategy, and why?',
    'How did the Black press shape what people knew about the new groups?',
    'What part did women such as Ida B. Wells and Mary Church Terrell play?',
    'Which court cases set the limits the early NAACP had to work within?',
    'Did the NAACP’s first years change daily life in the South, or only the wording of the law?',
  ],
  kinds: {
    book: 33,
    'article-journal': 24,
    'article-newspaper': 26,
    webpage: 20,
    legal_case: 10,
    interview: 8,
    personal_communication: 8,
    document: 8,
    speech: 4,
    'article-magazine': 3,
    graphic: 2,
    map: 2,
  },
  notes: 500,
  unsorted: 36,
  pdfs: [
    {
      file: 'souls-of-black-folk-1903.pdf',
      source: {
        type: 'book',
        author: [{ family: 'Du Bois', given: 'W. E. B.' }],
        title: 'The Souls of Black Folk: Essays and Sketches',
        publisher: 'A. C. McClurg',
        'publisher-place': 'Chicago',
        issued: { 'date-parts': [[1903]] },
      },
      notes: 14,
    },
    {
      file: 'crisis-1920-10.pdf',
      source: {
        type: 'article-magazine',
        title: 'The Crisis, Homes number',
        'container-title': 'The Crisis',
        volume: '20',
        issue: '6',
        issued: { 'date-parts': [[1920, 10]] },
      },
      notes: 12,
    },
  ],
  thesis: {
    claim:
      'The Niagara Movement failed as an organization, but it did what Washington’s quieter methods could not: it made demands for full citizenship in public, by name, and it taught a small group of Black and white reformers to work in the open. The NAACP kept the demands and dropped the confrontation, choosing the courts and the press over mass protest, and that choice shaped the next fifty years. The revolution was in what people felt entitled to ask for. The reaction, in the South and in many northern cities, was to answer with more law and more violence. The reform that followed came slowly and mostly on paper, and I will argue that its first real effect was to give ordinary people a place to send their complaints.',
    reasons: [
      'Du Bois and Washington disagreed about method more than about goals, and the disagreement became public at Niagara in 1905.',
      'The riot in Springfield in 1908 turned sympathy among white northerners into an organization with money and lawyers.',
      'The early legal cases lost more often than they won, but they built a record that later lawyers used.',
      'Black newspapers carried the story to readers who never saw a meeting, and they argued with each other about it.',
      'Women organized the local branches and the petitions, and were left out of most of the officer lists.',
      'In the South, daily life changed little before 1915, and the first gains were in what people could report and record.',
    ],
    significance:
      'The way the early organizers chose between protest and the courts is still how Americans argue about change. Looking at those first years shows that the choice was made under pressure, with little money, and that it could have gone another way.',
  },
  affinity: {
    legal_case: [6, 3],
    'article-newspaper': [4, 2],
    interview: [5, 7],
    personal_communication: [0, 5],
    document: [1, 3],
    speech: [0, 1],
    book: [0, 1, 3, 7],
    'article-journal': [3, 7, 0],
    webpage: [2, 4],
    graphic: [2],
    map: [7],
  },
};

const CLOCKS: Spec = {
  seed: 2471,
  title: 'Measuring time and place: from eclipses to satellites',
  style: 'apa-7',
  pool: SCIENCE,
  topic:
    'How people have used the sky to know the time and where they are, and why a billionth of a second now matters.',
  questions: [
    'How did astronomers use eclipses to date events and fix calendars?',
    'Why did sailors need the moons of Jupiter to find longitude?',
    'Why does a satellite’s clock have to be so exact?',
    'What does it mean for a gas to cool when it expands?',
  ],
  kinds: { book: 6, 'article-journal': 9, webpage: 6, interview: 2, 'article-magazine': 2, 'article-newspaper': 2 },
  notes: 80,
  unsorted: 6,
  pdfs: [
    {
      file: 'arxiv-2412.20407-egyptian-kings-eclipse.pdf',
      source: {
        type: 'article-journal',
        author: [{ family: 'Sparavigna', given: 'Amelia Carolina' }],
        title: 'Two Egyptian Kings, Shepseskaf and Userkaf, and a solar eclipse (2471 BC)',
        'container-title': 'arXiv',
        URL: 'https://arxiv.org/abs/2412.20407',
        issued: { 'date-parts': [[2024]] },
      },
      notes: 10,
    },
    {
      file: 'arxiv-2501.15884-galileo-satellite-navigation.pdf',
      source: {
        type: 'article-journal',
        author: [{ family: 'De Angelis', given: 'Alessandro' }],
        title: 'Galileo Galilei and satellite navigation',
        'container-title': 'arXiv',
        URL: 'https://arxiv.org/abs/2501.15884',
        issued: { 'date-parts': [[2025]] },
      },
      notes: 10,
    },
    {
      file: 'arxiv-2410.24217-joule-expansion-quantum-gas.pdf',
      source: {
        type: 'article-journal',
        author: ['Ho', 'Fischer', 'Martirosyan', 'Morris', 'Etrych', 'Eigen', 'Hadzibabic'].map((family) => ({
          family,
          given: '',
        })),
        title: 'Joule expansion of a quantum gas',
        'container-title': 'arXiv',
        URL: 'https://arxiv.org/abs/2410.24217',
        issued: { 'date-parts': [[2025]] },
      },
      notes: 10,
    },
  ],
  affinity: { 'article-journal': [0, 1, 2, 3], book: [0, 1], webpage: [2], interview: [2], 'article-newspaper': [2] },
};

const LONG = (word: string, n: number) => Array.from({ length: n }, (_, i) => `${word}${i + 1}`).join(' ');

// Edge cases by hand: long and odd names, nothing known about a source, long quotes, and a question with no notes.
async function edges(): Promise<{ id: ID; doc: Y.Doc }> {
  const id = uuidv7();
  const doc = new Y.Doc();
  createProject(doc, { id, title: 'Edge cases: long titles, odd names, long quotes', style: 'mla-9' });
  const q = [
    'A question with no notes filed under it',
    `${'Why did so many different groups, in so many different places and over so many different years, choose the same few words to describe what they wanted, and what does that say about the way the words were passed along? '.repeat(2)}`,
    'A short one?',
  ].map((t) => createQuestion(doc, t));
  const src = async (csl: Omit<CslItem, 'id'>, role?: 'primary' | 'secondary', file?: string) => {
    const made = { csl, role: role as 'primary' };
    const s = await addSource(doc, id, made, '', file);
    if (!role) setSourceFields(doc, s.id, { role: undefined });
    return s;
  };

  const longTitle = await src(
    {
      type: 'book',
      author: [{ family: 'Whitcombe-Featherstonehaugh', given: 'Bartholomew Alistair Ignatius' }],
      title: `${LONG('Word', 40)}: and the subtitle that goes on, ${LONG('part', 30)}`,
      publisher: 'The University Press of an Institution With an Extremely Long Name, Founded in the Reign of Someone',
      issued: { 'date-parts': [[1987]] },
    },
    'secondary',
  );
  const crowd = await src(
    {
      type: 'article-journal',
      author: Array.from({ length: 42 }, (_, i) => ({ family: `Collaborator${i + 1}`, given: `Given${i + 1}` })),
      title: 'A paper with forty-two authors',
      'container-title': 'Journal of Large Collaborations',
      issued: { 'date-parts': [[2021]] },
    },
    'secondary',
  );
  const names = await Promise.all(
    [
      [{ family: '张', given: '伟' }, '关于地方志的研究'],
      [{ family: 'Müller-Łukasiewicz', given: 'Józef Ðorđe' }, 'Über die Entstehung der Karten'],
      [{ family: 'Иванова', given: 'Анастасия Петровна' }, 'Записки о дороге'],
      [{ family: 'الفاسي', given: 'ليلى' }, 'رحلة إلى الأندلس'],
      [{ family: 'Nuñez-O’Brien', given: 'Zoë' }, 'Café culture and the café’s clock'],
      [{ family: '山田', given: '太郎' }, '日本の鉄道の歴史'],
    ].map(([author, title]) =>
      src(
        { type: 'book', author: [author as Name], title: title as string, issued: { 'date-parts': [[2003]] } },
        'secondary',
      ),
    ),
  );
  const bare = await src({
    type: 'webpage',
    title: 'A page with no author and no date',
    URL: 'https://archive.example.org/bare',
  });
  const untitled = await src({ type: 'document' });
  const brown = await src(
    {
      type: 'legal_case',
      title: 'Brown v. Board of Education',
      'container-title': 'U.S.',
      volume: '347',
      page: '483',
      issued: { 'date-parts': [[1954]] },
    },
    'primary',
    'us-reports-347-483-brown-v-board.pdf',
  );
  await src(
    { type: 'book', title: 'Pages that start at 47', issued: { 'date-parts': [[1999]] } },
    'secondary',
    'page-labels-from-47.pdf',
  );
  const gone = await src(
    { type: 'book', title: 'A source that was deleted', issued: { 'date-parts': [[2001]] } },
    'secondary',
  );

  const quote = (n: number) =>
    Array.from({ length: n }, (_, i) => `Sentence ${i + 1} of a quote that keeps going and going.`).join(' ');
  const notes: [ID, NewNote, number | undefined][] = [
    [
      longTitle.id,
      {
        sourceId: longTitle.id,
        evidence: { quote: quote(60), selectors: [], locator: { label: 'page', value: '1,204-1,231' } },
      },
      1,
    ],
    [
      longTitle.id,
      {
        sourceId: longTitle.id,
        evidence: { quote: quote(250), selectors: [], locator: { label: 'chapter', value: 'XIV' } },
      },
      1,
    ],
    [
      crowd.id,
      {
        sourceId: crowd.id,
        thinking: { kind: 'idea', text: `${quote(40)}\n\nA second paragraph of my own thinking.`, blind: false },
      },
      1,
    ],
    [
      names[0]?.id as ID,
      {
        sourceId: names[0]?.id as ID,
        evidence: { quote: '地方志记载了每一年的收成与税赋。', selectors: [], locator: { label: 'page', value: '12' } },
      },
      2,
    ],
    [
      names[2]?.id as ID,
      {
        sourceId: names[2]?.id as ID,
        evidence: {
          quote: 'Дорога шла вдоль реки, и до вечера мы никого не встретили.',
          selectors: [],
          locator: { label: 'page', value: '88' },
        },
      },
      2,
    ],
    [
      names[3]?.id as ID,
      {
        sourceId: names[3]?.id as ID,
        evidence: { quote: 'وصلنا إلى المدينة عند الغروب.', selectors: [], locator: { label: 'page', value: '5' } },
      },
      undefined,
    ],
    [
      names[4]?.id as ID,
      {
        sourceId: names[4]?.id as ID,
        thinking: { kind: 'paraphrase', text: 'Café, naïve, résumé, façade, jalapeño, Ångström.', blind: true },
      },
      1,
    ],
    [bare.id, { sourceId: bare.id, evidence: { quote: 'No page, no label.', selectors: [] } }, 2],
    [
      untitled.id,
      { sourceId: untitled.id, thinking: { kind: 'idea', text: 'Source with nothing filled in yet.', blind: false } },
      undefined,
    ],
    [
      brown.id,
      {
        sourceId: brown.id,
        evidence: {
          quote: 'Separate educational facilities are inherently unequal.',
          selectors: [],
          locator: { label: 'page', value: '495' },
          ...(brown.blob && { blob: brown.blob }),
        },
      },
      2,
    ],
    [
      gone.id,
      {
        sourceId: gone.id,
        thinking: { kind: 'idea', text: 'A note on a source that is deleted below.', blind: false },
      },
      undefined,
    ],
  ];
  for (const [, init, question] of notes) {
    const noteId = createNote(doc, init);
    if (question !== undefined) fileNote(doc, noteId, q[question] as ID);
  }
  const quoted = createNote(doc, {
    sourceId: names[1]?.id as ID,
    evidence: { quote: quote(8), selectors: [], locator: { label: 'page', value: '33' } },
  });
  setSpeaker(doc, quoted, { name: 'Pastor Bartholomew Oyelaran-Fitzgerald of the Second Church' });
  const deadNote = createNote(doc, {
    sourceId: longTitle.id,
    thinking: { kind: 'idea', text: 'A note that was deleted.', blind: false },
  });
  tombstone(doc, 'note', deadNote);
  tombstone(doc, 'source', gone.id);
  return { id, doc };
}

async function onlySources(): Promise<{ id: ID; doc: Y.Doc }> {
  const r = rngOf(1861);
  const id = uuidv7();
  const doc = new Y.Doc();
  createProject(doc, { id, title: 'Sources only, no questions yet', style: 'apa-7' });
  const kinds: Kind[] = ['book', 'article-journal', 'webpage', 'article-newspaper', 'interview', 'document'];
  const ids: ID[] = [];
  for (let i = 0; i < 12; i++) {
    const made = make(kinds[i % kinds.length] as Kind, r, HISTORY, i);
    ids.push((await addSource(doc, id, made, i % 3 ? '' : pick(r, HISTORY.annotations))).id);
  }
  for (let i = 0; i < 5; i++) {
    createNote(doc, {
      sourceId: ids[i * 2] as ID,
      evidence: {
        quote: quoteOf(r, HISTORY),
        selectors: [],
        locator: { label: 'page', value: String(between(r, 1, 300)) },
      },
    });
  }
  return { id, doc };
}

function empty(): { id: ID; doc: Y.Doc } {
  const id = uuidv7();
  const doc = new Y.Doc();
  createProject(doc, { id, title: 'Empty project', style: 'mla-9' });
  return { id, doc };
}

// Builds every project and writes it. The run number goes on the titles after the first, so two sets tell apart in
// the project list; the data is the same each time.
export async function seedAll(onProgress: (done: string) => void): Promise<Seeded[]> {
  const run = Number(localStorage.getItem(RUNS_KEY) ?? '0') + 1;
  const tag = run > 1 ? ` (set ${run})` : '';
  const builders: (() => Promise<{ id: ID; doc: Y.Doc }>)[] = [
    () => compose(NIAGARA),
    () => compose(CLOCKS),
    edges,
    onlySources,
    async () => empty(),
  ];
  const out: Seeded[] = [];
  for (const build of builders) {
    const { id, doc } = await build();
    doc.getMap('meta').set('title', `${doc.getMap('meta').get('title')}${tag}`);
    await save(id, doc);
    const live = [...(doc.getMap('sources') as Y.Map<Y.Map<unknown>>).values()].filter((m) => !m.get('deletedAt'));
    const liveIds = new Set(live.map((m) => m.get('id')));
    const notes = [...(doc.getMap('notes') as Y.Map<Y.Map<unknown>>).values()].filter(
      (m) => !m.get('deletedAt') && liveIds.has(m.get('sourceId')),
    );
    const questions = [...(doc.getMap('questions') as Y.Map<Y.Map<unknown>>).values()].filter(
      (m) => !m.get('deletedAt'),
    );
    const title = doc.getMap('meta').get('title') as string;
    out.push({ id, title, sources: live.length, notes: notes.length, questions: questions.length });
    onProgress(title);
  }
  askPersist();
  localStorage.setItem(RUNS_KEY, String(run));
  return out;
}
