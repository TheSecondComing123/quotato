import { version } from '$app/env';
import { assets, immutable, prerendered } from '$app/manifest';
import { self } from '$app/service-worker';

// Offline (V8, decision 0017): every page, script and static file is cached per version; anything else the app asks for, the
// lookups above all, goes to the network as before. A new version waits until a tab's Reload (lib/update).
const CACHE = `quotato-${version}`;
const OURS = (key: string) => key.startsWith('quotato-'); // static/sw-kill.js deletes the same

const url = (path: string) => new URL(path, self.registration.scope).href;
self.addEventListener('install', (e) => {
  // Pages and static files keep their URLs from release to release: fetched past the HTTP cache, so a fresh copy of
  // the last release can't be cached as this one.
  const fresh = [...assets, ...prerendered].map((a) => new Request(url(a.path), { cache: 'reload' }));
  // A failed install leaves no half cache for the next activation to keep in place of this one's.
  const fill = caches.open(CACHE).then((c) => c.addAll([...immutable.map((a) => url(a.path)), ...fresh]));
  e.waitUntil(fill.catch((err) => caches.delete(CACHE).then(() => Promise.reject(err))));
});

// The last release's cache stays until the next one: a tab still on it, holding a write the browser refused
// (lib/update.svelte.ts), can still load its own scripts.
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => {
      const older = keys.filter((k) => OURS(k) && k !== CACHE);
      return Promise.all(older.slice(0, -1).map((k) => caches.delete(k)));
    }),
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  // A page's query names the project: /p/?id=… is the cached /p/. A host's `Vary: Origin` would miss a module
  // script's request, which has an Origin the precache's didn't; each cache is one version, so Vary can't matter.
  const options = { ignoreSearch: true, ignoreVary: true };
  // Only a hashed build file falls back to the last release's cache: its name is its content.
  const built = e.request.url.startsWith(url('_app/immutable/'));
  e.respondWith(
    (async () =>
      (await caches.match(e.request, { ...options, cacheName: CACHE })) ??
      (built ? await caches.match(e.request, options) : undefined) ??
      fetch(e.request))(),
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'update') self.skipWaiting();
});
