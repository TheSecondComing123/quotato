import { exportBackup, type Files, importBackup } from '@quotato/core/file/backup';

export type Req =
  | { type: 'export'; update: Uint8Array; files: Files; exportedAt: string }
  | { type: 'import'; file: Blob };

const scope = self as unknown as Worker;

// One job per worker. 'applying' tells the app a Yjs update is about to be applied, so it can start the
// watchdog that terminates this worker (design: applyUpdateV2 under a 10 s parent-side watchdog).
scope.onmessage = async ({ data }: MessageEvent<Req>) => {
  const applying = () => scope.postMessage({ type: 'applying' });
  if (data.type === 'export') {
    const result = await exportBackup(data.update, data.files, data.exportedAt);
    scope.postMessage({ type: 'done', result }, result.ok ? [result.value.zip.buffer] : []);
    return;
  }
  // `doc` isn't cloneable and the app re-applies `update` anyway; only plain data goes back.
  const r = await importBackup(data.file, applying);
  const result = r.ok ? { ...r, value: { ...r.value, doc: undefined } } : r;
  scope.postMessage({ type: 'done', result });
};
