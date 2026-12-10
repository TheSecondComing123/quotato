import type { Finding, Snapshot } from '@quotato/core/checks/engine';
import { rpc } from './workers/rpc.ts';

// Checks run off the main thread, on a snapshot taken there. A worker that died answers undefined, and the
// next call starts a new one.
let call: ((req: { snapshot: Snapshot }) => Promise<Finding[] | undefined>) | undefined;
const checksWorker = () =>
  (call ??= rpc<{ snapshot: Snapshot }, Finding[] | undefined>(
    new Worker(new URL('./workers/checks.worker.ts', import.meta.url), { type: 'module' }),
    () => undefined,
    () => {
      call = undefined;
    },
  ));

export const runChecks = (snapshot: Snapshot) => checksWorker()({ snapshot });
