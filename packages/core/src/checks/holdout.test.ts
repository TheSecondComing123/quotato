import { expect, it } from 'vitest';
import q001 from '../../../fixtures/holdout/q001.json';
import q002 from '../../../fixtures/holdout/q002.json';
import q003 from '../../../fixtures/holdout/q003.json';
import q009 from '../../../fixtures/holdout/q009.json';
import type { CslItem, CslLocatorLabel, Note, Project, Source, StyleId } from '../model/types';
import { detect, type Identifier } from '../sources/detect';
import { ingest } from '../sources/ingest';
import { lookup } from '../sources/lookup';
import { type Recording, replay } from '../sources/replay';
import type { Finding, Snapshot } from './engine';
import { check } from './rules';

// `pnpm holdout` (plan M4 step 6, PRD H5). Recall gates per code on the frozen fixtures; the false-flag
// rate gates on the holdout's clean entries plus the fixtures' quiet cases, all four checks together.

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
const source = (id: string, csl: object, ids: Source['ids'] = {}): Source => ({
  id,
  order: id,
  csl: { ...csl, id } as CslItem,
  provenance: {},
  ids,
  blobs: {},
  annotation: '',
  createdAt: T,
  updatedAt: T,
});
const snap = (style: StyleId, sources: Source[], notes: Note[] = []): Snapshot => ({
  project: { style } as Project,
  sources,
  notes,
  dismissed: {},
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
const CODES = ['Q001', 'Q002', 'Q003', 'Q009'];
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

it('H5: recall per code on the fixtures, false flags on the holdout and quiet cases', async () => {
  // Q001 and Q003: one entry per case.
  for (const c of [...q001.cases, ...q003.cases]) {
    const found = check(snap(STYLE[c.style] as StyleId, [source(c.id, c.csl)])).map(label);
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

  // The real holdout: each bibliography is a project, every check runs.
  for (const [file, bib] of holdout) {
    const name = (file.split('/').pop() as string).replace('.json', '');
    const srcs = bib.entries.map((e, i) => source(`${name}#${i}`, e.csl));
    const found = check(snap(STYLE[bib.style] as StyleId, srcs));
    bib.entries.forEach((e, i) => {
      const mine = found.filter((f) => f.targetId === `${name}#${i}`).map(label);
      const labels = e.proposed.map((p) => p.split(' ')[0] as string);
      if (labels.length === 0) {
        clean++;
        if (mine.length) falseFlags.push(`${name}#${i}: ${mine.join(', ')}`);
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
    `extra findings on flagged fixture cases (not gated): ${extras.length}`,
    ...extras.map((f) => `  ${f}`),
    `real holdout, labelled mistakes (not gated): ${realRecall.tp} of ${realRecall.tp + realRecall.fn} found${realRecall.misses.length ? `; missed ${realRecall.misses.join(', ')}` : ''}`,
  );
  console.log(lines.join('\n'));

  expect(clean).toBe(150 + q001.counts.quiet + q003.counts.quiet + 4 + 10);
  for (const code of CODES) {
    const { tp, fn } = recall[code] as Tally;
    expect(tp / (tp + fn), code).toBeGreaterThanOrEqual(0.9);
  }
  expect(falseFlags.length / clean).toBeLessThanOrEqual(0.05);
});

it('wilson matches a known interval', () => {
  const [lo, hi] = wilson(14, 14);
  expect(lo).toBeCloseTo(0.7847, 3);
  expect(hi).toBe(1);
});
