import { err, type Result } from '@quotato/core/errors';
import type { CslItem, Note, StyleId } from '@quotato/core/model/types';
import { rpc } from './workers/rpc.ts';

export type Mode = 'entry' | 'intext' | 'bibliography' | 'noteFull' | 'noteShort';
export type Locator = { label: string; value: string };
export type Rendered = { html: string; text: string };
export type Entry = Rendered & { id: string };
export type Speaker = NonNullable<Note['speaker']>;
type Req =
  | { type: 'setItems'; style: StyleId; items: CslItem[] }
  | { type: 'render'; style: StyleId; itemId: string; mode: Mode; locator?: Locator; speaker?: Speaker }
  | { type: 'list'; style: StyleId; ids: string[] };

export const MODES: Record<StyleId, Mode[]> = {
  'mla-9': ['entry', 'intext'],
  'chicago-17-notes': ['noteFull', 'noteShort', 'bibliography'],
  'apa-7': ['bibliography', 'intext'],
};

let call: ((req: Req) => Promise<Result<Rendered | Entry[]>>) | undefined;
const cite = () =>
  (call ??= rpc<Req, Result<Rendered | Entry[]>>(
    new Worker(new URL('./workers/cite.worker.ts', import.meta.url), { type: 'module' }),
    () => err('C002', 'cite worker failed to load'),
    () => {
      call = undefined;
    },
  ));

// The worker handles messages in order, so renders after setItems see the new item set.
export const setItems = (style: StyleId, items: CslItem[]) => cite()({ type: 'setItems', style, items });

export async function render(
  style: StyleId,
  itemId: string,
  mode: Mode,
  locator?: Locator,
  speaker?: Speaker,
): Promise<Rendered> {
  const r = await cite()({
    type: 'render',
    style,
    itemId,
    mode,
    ...(locator && { locator }),
    ...(speaker && { speaker }),
  });
  if (!r.ok) throw new Error(r.error.code);
  return r.value as Rendered;
}

// The entries for `ids` in the style's order, after a setItems that registered them.
export async function list(style: StyleId, ids: string[]): Promise<Entry[]> {
  const r = await cite()({ type: 'list', style, ids });
  if (!r.ok) throw new Error(r.error.code);
  return r.value as Entry[];
}
