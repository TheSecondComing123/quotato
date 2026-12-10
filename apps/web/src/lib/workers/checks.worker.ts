import type { Snapshot } from '@quotato/core/checks/engine';
import { check } from '@quotato/core/checks/rules';

// The app's tsconfig has the DOM lib, where `self` is a Window; a dedicated worker's global talks like a Worker.
const scope = self as unknown as Worker;

// Checks are pure over a snapshot (design doc, checks engine), so the page sends one and gets findings back.
scope.onmessage = ({ data }: MessageEvent<{ id: number; snapshot: Snapshot }>) => {
  scope.postMessage({ id: data.id, result: check(data.snapshot) });
};
