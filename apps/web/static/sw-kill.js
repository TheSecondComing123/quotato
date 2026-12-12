// The kill switch (decision 0017): copied over service-worker.js when a release breaks the app offline. It takes over
// at once and deletes Quotato's caches; each tab reloads onto the network once its saves are in (lib/update.svelte.ts).
// With no fetch handler it stays registered harmlessly, so pages registering it again change nothing, until the next
// release replaces it.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('quotato-')).map((k) => caches.delete(k)))),
  ),
);
