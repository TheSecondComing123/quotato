import { dev } from '$app/env';
import { openSessions } from './storage/project.svelte.ts';

// A new version (V8, decision 0017) waits until Reload in any tab. Then every tab reloads once its saves are in; a
// tab holding a write the browser refused shows Reload instead, so the reload can't lose it.
export const update = $state({ ready: false });
let waiting: ServiceWorker | null = null;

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
    await Promise.all([...openSessions].map((s) => s.settled()));
    waiting = null;
    if ([...openSessions].some((s) => s.unsaved)) update.ready = true;
    else location.reload();
  });
}

export function reload() {
  if (waiting) waiting.postMessage('update');
  else location.reload();
}
