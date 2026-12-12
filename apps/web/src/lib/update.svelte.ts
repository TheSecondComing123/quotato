import { dev } from '$app/env';
import { openSessions } from './storage/project.svelte.ts';

// A new version (V8, decision 0017) waits until Reload in any tab. Then every tab reloads once its saves are in; a
// tab holding a write the browser refused shows Reload instead, so the reload can't lose it.
export const update = $state({ ready: false });
let waiting: ServiceWorker | null = null;
// Work outside a session that a reload would cut in half, such as a backup being restored.
const held = new Set<Promise<unknown>>();
export function hold<T>(work: Promise<T>): Promise<T> {
  held.add(work);
  return work.finally(() => held.delete(work));
}

export async function register() {
  if (dev || !('serviceWorker' in navigator)) return;
  const reg = await navigator.serviceWorker.register('/service-worker.js', { updateViaCache: 'none' });
  // The first version installs quietly; only a later one replaces a running app.
  const check = () => {
    if (!reg.waiting || !navigator.serviceWorker.controller) return;
    waiting = reg.waiting;
    update.ready = true;
  };
  check();
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    w?.addEventListener('statechange', () => w.state === 'installed' && check());
  });
  navigator.serviceWorker.addEventListener('controllerchange', async () => {
    await settle();
    waiting = null;
    if ([...openSessions].some((s) => s.unsaved)) update.ready = true;
    else location.reload();
  });
}

// Work that starts while this waits, a restore begun meanwhile, is waited for too.
async function settle() {
  do await Promise.allSettled([...held, ...[...openSessions].map((s) => s.settled())]);
  while (held.size || [...openSessions].some((s) => s.saving));
}

export async function reload() {
  if (waiting) waiting.postMessage('update');
  else {
    await settle();
    location.reload();
  }
}
