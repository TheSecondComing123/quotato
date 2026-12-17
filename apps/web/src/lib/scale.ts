// How a screen changes with the size of what it lists (docs: the redesign plan, "Shared system"). One set of
// thresholds, so Sources, Notes and Bibliography change at the same counts.

/** Up to this many items a screen shows all of them, no grouping, and says its summary in a sentence. */
export const TINY = 12;
/** Past this many a list is grouped by default and its summary names only the few that matter. */
export const LARGE = 60;
/** Rows a group draws before "Show N more". */
export const FOLD = 25;

export type Tier = 'tiny' | 'mid' | 'large';
export const tierOf = (n: number): Tier => (n <= TINY ? 'tiny' : n <= LARGE ? 'mid' : 'large');

/** What a group draws: every row up to FOLD plus a little slack (so "Show 2 more" never hides 2 rows), then FOLD more per `opened`. */
export function fold(total: number, opened = 0): { shown: number; left: number } {
  const cap = total <= FOLD + 5 ? total : FOLD * (1 + opened);
  const shown = Math.min(total, cap);
  return { shown, left: total - shown };
}

export type Part = { key: string; label: string; count: number; colour?: number | undefined };

/** The parts of a whole a summary names: zeros dropped, the largest `max` kept in their given order, the rest counted. */
export function named(parts: Part[], max: number): { named: Part[]; more: number } {
  const live = parts.filter((p) => p.count > 0);
  if (live.length <= max) return { named: live, more: 0 };
  const keep = new Set([...live].sort((a, b) => b.count - a.count).slice(0, max));
  return { named: live.filter((p) => keep.has(p)), more: live.length - max };
}

/** Things that need attention, for a summary: zeros are never shown, and a large collection names its first three. */
export const attention = <T extends { count: number }>(items: T[], tier: Tier): T[] =>
  items.filter((i) => i.count > 0).slice(0, tier === 'large' ? 3 : undefined);
