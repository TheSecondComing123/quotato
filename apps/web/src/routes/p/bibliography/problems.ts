import type { Mode } from '#lib/cite.ts';
import type { fixItems } from '#lib/fixes.ts';
import { strings } from '#lib/strings.ts';

type Item = ReturnType<typeof fixItems>[number];
export type Kind = 'fix' | 'note' | 'role' | 'annotation' | 'stale' | 'suggest';

// What kind of problem a source is filed under, by the first thing wrong with it: the details of the citation, then
// its notes, then what the options ask for, then copies that went out of date.
export const kindOf = (t: Item): Kind =>
  t.empty || t.findings.length
    ? 'fix'
    : t.notes.length
      ? 'note'
      : t.role
        ? 'role'
        : t.annotation
          ? 'annotation'
          : t.stale.length
            ? 'stale'
            : 'suggest';

// How many things are wrong with it, for "and 2 more".
export const problemsIn = (t: Item) =>
  t.findings.length +
  t.notes.reduce((n, x) => n + x.findings.length, 0) +
  t.suggestions.length +
  Number(t.role) +
  Number(t.annotation) +
  Number(t.empty) +
  t.stale.length;

// The first thing wrong with it, in the words the student sees when the row opens.
export function issueOf(t: Item): string {
  return t.empty
    ? strings.printsNothing
    : t.findings[0]
      ? strings.finding(t.findings[0])
      : t.notes[0]?.findings[0]
        ? strings.finding(t.notes[0].findings[0])
        : t.role
          ? strings.noRole
          : t.annotation
            ? strings.noAnnotation
            : t.stale[0]
              ? strings.staleCopy(t.stale[0].copy.mode as Mode, t.stale[0].copy.locator?.value)
              : t.suggestions[0]
                ? strings.finding(t.suggestions[0])
                : '';
}
