import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';

// Order keys for lists in the doc (VD6): fractional keys, sorted by (key, id). A record with no key reads its id as
// its key (D12). Ids are UUIDv7 and start with a digit, and fractional keys with a letter, so the keyless records
// always sort first.
const keyless = (k: string) => !/^[A-Za-z]/.test(k);

// What placeAt can read: a key it made, or none (an id).
export function validKey(k: string) {
  try {
    if (!keyless(k)) generateKeyBetween(k, null);
    return true;
  } catch {
    return false;
  }
}

// Halvings toward a random side of the gap, so two devices placing into one gap rarely make the same key; equal keys
// still sort by id.
const JITTER = 4;

function between(lo: string | null, hi: string | null, rand: () => number) {
  let k = generateKeyBetween(lo, hi);
  for (let i = 0; i < JITTER; i++) {
    if (rand() < 0.5) hi = k;
    else lo = k;
    k = generateKeyBetween(lo, hi);
  }
  return k;
}

// A key for an item placed at `index` of a sorted list of keys (the item itself left out). A neighbour equal to the one
// before it is passed over for the next distinct key (design, Invariants). Placing among keyless records gives all of
// them keys, in their order: `rekeyed` holds one per keyless record, first to last.
export function placeAt(keys: string[], at: number, rand = Math.random): { key: string; rekeyed: string[] } {
  const index = Math.min(at, keys.length); // past the end is the end
  const fixed = keys.findIndex((k) => !keyless(k));
  const loose = fixed === -1 ? keys.length : fixed;
  let list = keys;
  let rekeyed: string[] = [];
  if (index < loose) {
    rekeyed = generateNKeysBetween(null, keys[loose] ?? null, loose);
    list = [...rekeyed, ...keys.slice(loose)];
  }
  const lo = index > 0 && !keyless(list[index - 1] as string) ? (list[index - 1] as string) : null;
  let next = index;
  while (next < list.length && lo !== null && (list[next] as string) <= lo) next++;
  const hi = list[next] ?? null;
  return { key: between(lo, hi, rand), rekeyed };
}
