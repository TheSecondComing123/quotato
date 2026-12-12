import {
  createCiter,
  type Entry,
  type Locator,
  type Mode,
  type Rendered,
  type Speaker,
} from '@quotato/core/cite/render';
import { err, ok, type Result } from '@quotato/core/errors';
import type { CslItem, StyleId } from '@quotato/core/model/types';

type Req =
  | { id: number; type: 'setItems'; style: StyleId; items: CslItem[] }
  | { id: number; type: 'render'; style: StyleId; itemId: string; mode: Mode; locator?: Locator; speaker?: Speaker }
  | { id: number; type: 'list'; style: StyleId; ids: string[] };

// The app's tsconfig has the DOM lib, where `self` is a Window; a dedicated worker's global talks like a Worker.
const scope = self as unknown as Worker;

// One citer per style for the worker's life: building a citeproc engine takes about 20 ms (decision 0001).
const citers = new Map<StyleId, ReturnType<typeof createCiter>>();
function citer(style: StyleId) {
  const c = citers.get(style) ?? createCiter(style);
  citers.set(style, c);
  return c;
}

scope.onmessage = ({ data }: MessageEvent<Req>) => {
  let result: Result<Rendered | Entry[]>;
  if (data.type === 'render') {
    result = citer(data.style).render(data.itemId, data.mode, data.locator, data.speaker);
  } else if (data.type === 'list') {
    result = citer(data.style).list(data.ids);
  } else {
    try {
      citer(data.style).setItems(data.items);
      result = ok({ html: '', text: '' });
    } catch (e) {
      result = err('C002', String(e));
    }
  }
  scope.postMessage({ id: data.id, result });
};
