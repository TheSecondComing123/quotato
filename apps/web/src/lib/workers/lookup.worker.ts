import { err, type Result } from '@quotato/core/errors';
import type { Identifier } from '@quotato/core/sources/detect';
import { type Ingested, ingest } from '@quotato/core/sources/ingest';
import { lookup } from '@quotato/core/sources/lookup';

// The app's tsconfig has the DOM lib, where `self` is a Window; a dedicated worker's global talks like a Worker.
const scope = self as unknown as Worker;

// No mailto until the project has a contact address (fixtures README).
scope.onmessage = async ({ data }: MessageEvent<{ id: number; identifier: Identifier }>) => {
  let result: Result<Ingested>;
  try {
    const r = await lookup(data.identifier, fetch.bind(globalThis), { meta: import.meta.env.PUBLIC_META_ORIGIN });
    result = r.ok ? ingest(r.value.raw, r.value.origin) : r;
    // /meta is unreachable while the browser is online: the server is down, so the page goes to the manual
    // form instead of waiting (plan V2). Offline, it stays pending and fills in on reconnect.
    if (!result.ok && result.error.code === 'R001' && data.identifier.kind === 'url' && navigator.onLine) {
      result = err('R003', result.error.detail);
    }
  } catch (e) {
    result = err('R003', String(e));
  }
  scope.postMessage({ id: data.id, result });
};
