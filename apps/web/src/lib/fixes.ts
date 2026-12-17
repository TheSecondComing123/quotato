import type { Source } from '@quotato/core/model/types';
import { type bibliographyOptions, inBibliography, listNotes } from '@quotato/core/model/ydoc';
import type * as Y from 'yjs';
import type { sourceList } from './sources.svelte.ts';

// A source still being looked up has no citation yet; it joins the list when it has one.
export const listedOf = (sources: Source[]) =>
  inBibliography(sources.filter((s) => s.lookup !== 'pending' && s.lookup !== 'failed'));

const byKey = <T>(xs: T[], key: (x: T) => string) => {
  const out = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    const rest = out.get(k);
    if (rest) rest.push(x);
    else out.set(k, [x]);
  }
  return out;
};

// Bibliography's Fix panel, by source, and what Home counts: its findings and its notes', what the options ask of it,
// copies that have changed since, and suggestions once asked. An item in a collection isn't listed, but it's still
// checked and exported, and a note of it may need a fix or have been copied; a source still being looked up has
// nothing to check yet. A source the style prints nothing for is `unrendered`, which only Bibliography renders.
export function fixItems(
  doc: Y.Doc,
  list: ReturnType<typeof sourceList>,
  {
    listed,
    options,
    unrendered = [],
    asked = false,
  }: {
    listed: Source[];
    options: ReturnType<typeof bibliographyOptions>;
    unrendered?: Source[];
    asked?: boolean;
  },
) {
  // Read once for the whole list: a note's findings and a source's notes are looked up per source below, which for
  // 150 sources and 500 notes is the difference between 650 passes and 75,000.
  const found = byKey(list.findings, (f) => f.targetId);
  const findingsOf = (id: string) => found.get(id) ?? [];
  const noted = byKey(listNotes(doc), (n) => n.sourceId);
  const onList = new Set(listed);
  return list.sources
    .map((s) => {
      const on = onList.has(s);
      const checked = s.lookup !== 'pending' && s.lookup !== 'failed';
      const mine = checked ? findingsOf(s.id) : [];
      return {
        s,
        findings: mine.filter((f) => f.code !== 'Q010'),
        notes: (noted.get(s.id) ?? []).flatMap((n) => {
          const findings = findingsOf(n.id);
          return findings.length ? [{ n, findings }] : [];
        }),
        suggestions: checked && asked ? list.suggestions.filter((f) => f.targetId === s.id) : [],
        annotation: on && options.annotated && !s.annotation.trim(),
        // Q010 asks an NHD project for the role; this row has the buttons for it
        role: on && !s.role && (options.split || mine.some((f) => f.code === 'Q010')),
        empty: unrendered.includes(s),
        stale: list.stale[s.id] ?? [],
      };
    })
    .filter(
      (t) =>
        t.findings.length ||
        t.notes.length ||
        t.suggestions.length ||
        t.annotation ||
        t.role ||
        t.empty ||
        t.stale.length,
    );
}

// A citation that needs a fix is one source with a problem, counted once however many problems it has. Suggestions are
// optional, so they don't count. Home and Bibliography both say this number.
export const needsFix = (t: ReturnType<typeof fixItems>[number]) =>
  !!(t.findings.length || t.notes.length || t.annotation || t.role || t.empty || t.stale.length);

export const fixCount = (items: ReturnType<typeof fixItems>) =>
  items.reduce(
    (n, t) =>
      n +
      t.findings.length +
      t.notes.reduce((m, x) => m + x.findings.length, 0) +
      Number(t.annotation) +
      Number(t.role) +
      Number(t.empty) +
      t.stale.length,
    0,
  );
