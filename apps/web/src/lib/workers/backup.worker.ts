import { err } from '@quotato/core/errors';
import { exportBackup, type Files, importBackup } from '@quotato/core/file/backup';

export type Req =
  | { type: 'export'; update: Uint8Array; files: Files; exportedAt: string }
  | { type: 'import'; file: Blob };

const scope = self as unknown as Worker;

// One job per worker. 'applying' tells the app a Yjs update is about to be applied, so it can start the
// watchdog that terminates this worker (design: applyUpdateV2 under a 10 s parent-side watchdog).
// A throw in this async handler is an unhandled rejection, which never reaches Worker.onerror, so it
// answers with F015 instead.
scope.onmessage = async ({ data }: MessageEvent<Req>) => {
  const applying = () => scope.postMessage({ type: 'applying' });
  try {
    if (data.type === 'export') {
      const result = await exportBackup(data.update, data.files, data.exportedAt);
      scope.postMessage({ type: 'done', result }, result.ok ? [result.value.zip.buffer] : []);
      return;
    }
    // `doc` isn't cloneable and the app re-applies `update` anyway; only plain data goes back.
    const r = await importBackup(data.file, applying);
    const result = r.ok ? { ...r, value: { ...r.value, doc: undefined } } : r;
    scope.postMessage({ type: 'done', result });
  } catch (e) {
    scope.postMessage({ type: 'done', result: err('F015', String(e)) });
  }
};
