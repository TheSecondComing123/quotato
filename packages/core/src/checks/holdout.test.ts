import { expect, it } from 'vitest';
import pagetext from '../../../fixtures/anchoring/pagetext-e1.json';
import newLabels from '../../../fixtures/checks/holdout-labels.json';
import q004 from '../../../fixtures/checks/q004.json';
import q005 from '../../../fixtures/checks/q005.json';
import q006 from '../../../fixtures/checks/q006.json';
import q007 from '../../../fixtures/checks/q007.json';
import q008 from '../../../fixtures/checks/q008.json';
import q010 from '../../../fixtures/checks/q010.json';
import q001 from '../../../fixtures/holdout/q001.json';
import q002 from '../../../fixtures/holdout/q002.json';
import q003 from '../../../fixtures/holdout/q003.json';
import q009 from '../../../fixtures/holdout/q009.json';
import type { CslItem, CslLocatorLabel, Note, Origin, Project, Source, StyleId } from '../model/types';
import { reanchor, selectorsAt } from '../reader/anchor';
import { detect, type Identifier } from '../sources/detect';
import { ingest } from '../sources/ingest';
import { lookup } from '../sources/lookup';
import { type Recording, replay } from '../sources/replay';
import type { Finding, Snapshot } from './engine';
import { check } from './rules';

// `pnpm holdout` (plan M4 step 6, PRD H5, widened in V7). Recall gates per code on the frozen fixtures; the
// false-flag rate gates on the holdout's clean entries plus the fixtures' quiet cases, all ten checks together.

declare global {
  interface ImportMeta {
    glob<T>(pattern: string, opts: { eager: true; import: 'default' }): Record<string, T>;
  }
}

type Locator = { label: CslLocatorLabel; value: string };
type Entry = { asWritten: string; csl: Omit<CslItem, 'id'>; proposed: string[] };
type Bibliography = { source: string; style: string; entries: Entry[] };
const holdout = Object.entries(
  import.meta.glob<Bibliography>('../../../fixtures/holdout/*.json', { eager: true, import: 'default' }),
).filter(([f]) => !/\/q00\d\.json$/.test(f));
const recordings = Object.values(
  import.meta.glob<Recording>('../../../fixtures/recorded/*.json', { eager: true, import: 'default' }),
);

const STYLE: Record<string, StyleId> = { mla9: 'mla-9', chicago17: 'chicago-17-notes', chicago: 'chicago-17-notes' };

const T = '2026-12-09T00:00:00.000Z';
const source = (id: string, csl: object, ids: Source['ids'] = {}, provenance: Record<string, Origin> = {}): Source => ({
  id,
  order: id,
  csl: { ...csl, id } as CslItem,
  provenance,
  ids,
  blobs: {},
  annotation: '',
  createdAt: T,
  updatedAt: T,
});
const snap = (style: StyleId, sources: Source[], notes: Note[] = [], more: Partial<Snapshot> = {}): Snapshot => ({
  project: { style } as Project,
  sources,
  notes,
  dismissed: {},
  ...more,
});
const label = (f: Finding) => (f.field ? `${f.code}:${f.field}` : f.code);

// The student pasted `input`, which resolves to `recorded` (replay matches paths exactly, so the lookup
// uses the recording's own id); the source keeps the identifier as pasted, as paste() stores it.
async function looked(id: string, input: string, recorded: string): Promise<Source> {
  const identifier = detect(input) as Identifier;
  const rec = recordings.find((r) => `${r.id.replace(/\//g, '_')}.json` === recorded.replace(/^(doi|isbn)-/, ''));
  if (!rec) throw new Error(`no recording ${recorded}`);
  const r = await lookup(detect(rec.id) as Identifier, replay(recordings).fetch);
  if (!r.ok) throw new Error(`${input}: ${r.error.code}`);
  const i = ingest(r.value.raw, r.value.origin);
  if (!i.ok) throw new Error(`${input}: ${i.error.code}`);
  return source(id, i.value.csl, identifier.kind === 'doi' ? { doi: identifier.value } : { isbn: [identifier.value] });
}

type Tally = { tp: number; fn: number; misses: string[] };
const CODES = ['Q001', 'Q002', 'Q003', 'Q004', 'Q005', 'Q006', 'Q007', 'Q008', 'Q009', 'Q010'];
const recall: Record<string, Tally> = Object.fromEntries(CODES.map((c) => [c, { tp: 0, fn: 0, misses: [] }]));
const tally = (code: string, hit: boolean, what: string) => {
  const t = recall[code] as Tally;
  if (hit) t.tp++;
  else {
    t.fn++;
    t.misses.push(what);
  }
};
let clean = 0;
// The exit's own count: the real holdout alone, every code (plan V7).
const real = { clean: 0, flagged: 0 };
const falseFlags: string[] = [];
const extras: string[] = [];
const realRecall: Tally = { tp: 0, fn: 0, misses: [] };

function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 1];
  const p = k / n;
  const d = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
}

const pct = (x: number) => `${(100 * x).toFixed(1)}%`;

// Q004: the note as the reader would capture it from Quotato's own text of the page (extractor 1), found from
// the fixture's pdftotext quote the way a re-anchor finds it.
const PAGES = pagetext as Record<string, string[]>;
function captured(c: (typeof q004.cases)[number]): Snapshot {
  const pages = PAGES[c.pdf] as string[];
  const placed = reanchor(pages, {
    page: c.physicalPage,
    ranges: [{ start: 0, end: c.quote.length }],
    exact: c.quote,
    prefix: '',
    suffix: '',
  });
  if (!placed || placed.page !== c.physicalPage) throw new Error(`${c.id}: quote not found on its page`);
  const note: Note = {
    id: c.id,
    order: c.id,
    sourceId: 's',
    evidence: { quote: c.quote, blob: c.pdf, selectors: selectorsAt(pages, placed, 1) },
    ...(c.speaker && { speaker: c.speaker }),
    questions: {},
    createdAt: T,
    updatedAt: T,
  };
  return snap('mla-9', [source('s', c.source)], [note], {
    pages: { [`${c.pdf}:1:${c.physicalPage}`]: pages[c.physicalPage - 1] as string },
  });
}

it('H5: recall per code on the fixtures, false flags on the holdout and quiet cases', async () => {
  // Q001, Q003, Q005 to Q008: one entry per case, judged on the codes its file labels: the PoC's four for its
  // files, its own code for each of V7's (q007-08's missing date is Q001's, as q007.json says). Every code
  // runs on the real holdout below. Q005's APA cases wait for APA (V9).
  type Single = { id: string; style: string; csl: object; titleOrigin?: string; expected: string[] };
  const POC = ['Q001', 'Q002', 'Q003', 'Q009'];
  const singles: [Single[], string[]][] = [
    [[...q001.cases, ...q003.cases], POC],
    [q005.cases, ['Q005']],
    [q006.cases, ['Q006']],
    [q007.cases, ['Q007']],
    [q008.cases, ['Q008']],
  ];
  for (const [c, codes] of singles.flatMap(([cases, codes]) => cases.map((c) => [c, codes] as const))) {
    if (c.style === 'apa7') continue;
    const origin = c.titleOrigin ? { title: c.titleOrigin as Origin } : {};
    const found = check(snap(STYLE[c.style] as StyleId, [source(c.id, c.csl, {}, origin)]))
      .filter((f) => codes.includes(f.code))
      .map(label);
    if (c.expected.length === 0) {
      clean++;
      if (found.length) falseFlags.push(`${c.id}: ${found.join(', ')}`);
      continue;
    }
    for (const e of c.expected) tally(e.split(':')[0] as string, found.includes(e), c.id);
    const extra = found.filter((f) => !(c.expected as string[]).includes(f));
    if (extra.length) extras.push(`${c.id}: ${extra.join(', ')}`);
  }

  // Q002: each note on its source, in one project.
  const sources = Object.entries(q002.sources).map(([id, csl]) => source(id, csl));
  const notes = q002.notes.map(
    (n): Note => ({
      id: n.id,
      order: n.id,
      sourceId: n.source,
      ...(n.quote !== null && {
        evidence: { quote: n.quote, selectors: [], ...(n.locator && { locator: n.locator as Locator }) },
      }),
      questions: {},
      createdAt: T,
      updatedAt: T,
    }),
  );
  const onNotes = check(snap('mla-9', sources, notes)).filter((f) => f.code === 'Q002');
  for (const n of q002.notes) {
    const hit = onNotes.some((f) => f.targetId === n.id);
    if (n.expected.length) tally('Q002', hit, n.id);
    else {
      clean++;
      if (hit) falseFlags.push(`q002 ${n.id}: Q002`);
    }
  }

  // Q004: each case is a note on its page.
  for (const c of q004.cases) {
    const hit = check(captured(c)).some((f) => f.code === 'Q004');
    if (c.expected.length) tally('Q004', hit, c.id);
    else {
      clean++;
      if (hit) falseFlags.push(`${c.id}: Q004`);
    }
  }

  // Q010: each case is a project of sources, named and marked; only the role matters.
  for (const c of q010.cases) {
    const expected: string[] = c.expected;
    const srcs = c.sources
      .filter((s) => !('deletedAt' in s))
      // a source an item names is its collection
      .map((s) => {
        const parent = c.sources.some((x) => 'collectionId' in x && x.collectionId === s.id);
        return { ...source(s.id, { type: parent ? 'collection' : 'book', title: s.id }), ...s } as Source;
      });
    const found = check(
      snap('chicago-17-notes', srcs, [], {
        project: { style: 'chicago-17-notes', ...(c.isNhd && { nhd: { requiredTerms: [] } }) } as unknown as Project,
      }),
    )
      .filter((f) => f.code === 'Q010')
      .map((f) => `Q010:${f.targetId}`);
    for (const e of expected) tally('Q010', found.includes(e), `${c.id} ${e}`);
    for (const f of found) if (!expected.includes(f)) falseFlags.push(`${c.id}: ${f}`);
    clean += c.sources.length - expected.length;
  }

  // Q009: each list is a project. A pair counts once, whichever of the two is flagged.
  for (const list of q009.lists) {
    const srcs = await Promise.all(
      list.sources.map((s) =>
        'csl' in s ? source(s.id, s.csl as object) : looked(s.id, s.input as string, s.recorded as string),
      ),
    );
    const found = check(snap('mla-9', srcs)).filter((f) => f.code === 'Q009');
    const same = (f: Finding, [a, b]: string[]) =>
      (f.targetId === a && f.related === b) || (f.targetId === b && f.related === a);
    for (const pair of list.expected)
      tally(
        'Q009',
        found.some((f) => same(f, pair)),
        `${list.id} ${pair.join('+')}`,
      );
    for (const f of found) {
      if (!list.expected.some((p) => same(f, p)))
        falseFlags.push(`q009 ${list.id}: ${f.targetId} repeats ${f.related}`);
    }
    clean += list.sources.filter((s) => !list.expected.flat().includes(s.id)).length;
  }

  // The real holdout: each bibliography is a project, every check runs. A student typed every entry, titles too;
  // the new codes' labels are kept apart (holdout-labels.json).
  for (const [file, bib] of holdout) {
    const name = (file.split('/').pop() as string).replace('.json', '');
    const srcs = bib.entries.map((e, i) => source(`${name}#${i}`, e.csl, {}, { title: 'typed' }));
    const found = check(snap(STYLE[bib.style] as StyleId, srcs));
    bib.entries.forEach((e, i) => {
      const mine = found.filter((f) => f.targetId === `${name}#${i}`).map(label);
      const labels = [
        ...e.proposed.map((p) => p.split(' ')[0] as string),
        ...newLabels.entries.filter((l) => l.file === `${name}.json` && l.entry === i).flatMap((l) => l.expected),
      ];
      if (labels.length === 0) {
        clean++;
        real.clean++;
        if (mine.length) {
          real.flagged++;
          falseFlags.push(`${name}#${i}: ${mine.join(', ')}`);
        }
        return;
      }
      for (const l of labels) {
        if (mine.includes(l)) realRecall.tp++;
        else {
          realRecall.fn++;
          realRecall.misses.push(`${name}#${i} ${l}`);
        }
      }
    });
  }

  const lines = ['', 'H5 checks gate (pnpm holdout)', '', 'code  TP  FN  recall   Wilson 95%'];
  for (const code of CODES) {
    const { tp, fn, misses } = recall[code] as Tally;
    const [lo, hi] = wilson(tp, tp + fn);
    lines.push(
      `${code}  ${tp}  ${fn}  ${pct(tp / (tp + fn))}  ${pct(lo)}–${pct(hi)}${misses.length ? `  missed: ${misses.join(', ')}` : ''}`,
    );
  }
  const [flo, fhi] = wilson(falseFlags.length, clean);
  lines.push(
    '',
    `false flags: ${falseFlags.length} of ${clean} clean entries = ${pct(falseFlags.length / clean)} (Wilson 95% ${pct(flo)}–${pct(fhi)}), gate ≤ 5.0%`,
    ...falseFlags.map((f) => `  ${f}`),
    `real holdout alone: ${real.flagged} of ${real.clean} = ${pct(real.flagged / real.clean)}, gate ≤ 5.0%`,
    `extra findings on flagged fixture cases (not gated): ${extras.length}`,
    ...extras.map((f) => `  ${f}`),
    `real holdout, labelled mistakes (not gated): ${realRecall.tp} of ${realRecall.tp + realRecall.fn} found${realRecall.misses.length ? `; missed ${realRecall.misses.join(', ')}` : ''}`,
  );
  console.log(lines.join('\n'));

  // The holdout's 150 clean entries less the 3 holdout-labels.json flags, Q002's 4 quiet notes, Q009's 10 unrepeated
  // sources, Q005's 2 quiet cases outside APA, and Q010's 11 sources that need no role.
  expect(clean).toBe(
    147 +
      q001.counts.quiet +
      q003.counts.quiet +
      4 +
      10 +
      q004.counts.quiet +
      2 +
      q006.counts.quiet +
      q007.counts.quiet +
      q008.counts.quiet +
      11,
  );
  for (const code of CODES) {
    const { tp, fn } = recall[code] as Tally;
    expect(tp / (tp + fn), code).toBeGreaterThanOrEqual(0.9);
  }
  expect(falseFlags.length / clean).toBeLessThanOrEqual(0.05);
  expect(real.clean).toBe(147);
  expect(real.flagged / real.clean).toBeLessThanOrEqual(0.05);
});

it('wilson matches a known interval', () => {
  const [lo, hi] = wilson(14, 14);
  expect(lo).toBeCloseTo(0.7847, 3);
  expect(hi).toBe(1);
});
