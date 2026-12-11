import { err, ok, type Result } from '../errors';
import { type Ingested, ingest } from './ingest';

// Plan V3: a CSL-JSON file (Zotero, ZoteroBib, Quotato's own export.csl.json), one item or a list.
// Every item is read or the file is refused, naming the first that isn't.
export function readCslJson(text: string): Result<Ingested[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return err('R003', 'not JSON');
  }
  const items = Array.isArray(raw) ? raw : [raw];
  const out: Ingested[] = [];
  for (const [i, item] of items.entries()) {
    const r = ingest(item, 'csljson');
    if (!r.ok) return err('R003', `item ${i + 1}: ${r.error.detail}`);
    out.push(r.value);
  }
  return out.length ? ok(out) : err('R003', 'no items');
}
