import { version } from '$app/env';
import { assets, immutable, prerendered } from '$app/manifest';
import { self } from '$app/service-worker';

// Offline (V8, decision 0017): every page, script and static file is cached per version; anything else the app asks for, the
// lookups above all, goes to the network as before. A new version waits until a tab's Reload (lib/update).
const CACHE = `quotato-${version}`;
const OURS = (key: string) => key.startsWith('quotato-'); // static/sw-kill.js deletes the same

self.addEventListener('install', (e) => {
  const urls = [...immutable, ...assets, ...prerendered].map((a) => new URL(a.path, self.registration.scope).href);
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(urls)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => OURS(k) && k !== CACHE).map((k) => caches.delete(k)))),
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  // A page's query names the project: /p/?id=… is the cached /p/. A host's `Vary: Origin` would miss a module
  // script's request, which has an Origin the precache's didn't; each cache is one version, so Vary can't matter.
  const cached = caches.match(e.request, { cacheName: CACHE, ignoreSearch: true, ignoreVary: true });
  e.respondWith(cached.then((r) => r ?? fetch(e.request)));
});

self.addEventListener('message', (e) => {
  if (e.data === 'update') self.skipWaiting();
});
