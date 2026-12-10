import { expect, it, vi } from 'vitest';

// A throw inside the async handler is an unhandled rejection, which Worker.onerror never sees; the app
// would wait forever. The worker has to answer F015 itself.
it('a job that throws answers F015', async () => {
  const posted: unknown[] = [];
  vi.stubGlobal('self', { postMessage: (m: unknown) => posted.push(m) });
  await import('./backup.worker.ts');
  const run = (self as unknown as { onmessage: (e: { data: unknown }) => Promise<void> }).onmessage;
  await run({ data: { type: 'export', update: new Uint8Array(), files: undefined, exportedAt: '' } });
  await run({ data: { type: 'import', file: {} } });
  const failed = { type: 'done', result: { ok: false, error: { code: 'F015' } } };
  expect(posted).toMatchObject([failed, failed]);
  vi.unstubAllGlobals();
});
