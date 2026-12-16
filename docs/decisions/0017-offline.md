# 0017 Offline

Status: accepted

## The worker

`src/service-worker/` caches every page, script and static file under `quotato-<version>` when it installs (the reader, the PDF.js worker, cmaps, standard fonts, wasm and fonts: about 7 MB, and the sample project's opinion and its page text, 0.5 MB, so the sample opens offline too). It answers the app's own GET requests from that cache, ignoring the query (`/p/?id=…` is the cached `/p/`) and `Vary` (a host's `Vary: Origin` would miss a module script's request; each cache is one version). Anything else, the lookups and `/meta` above all, goes to the network as before and is never cached. Pages and static files keep their URLs between releases, so they're precached past the HTTP cache (`cache: 'reload'`). The last release's cache stays until the next one, and a miss falls back to it: a tab left on that release still loads its own scripts (its reader, opened for the first time, can fail its hash; it shows Reload). The reader can open offline because it is an inline document (decision 0016).

## Updates

The app registers the worker itself (`lib/update.svelte.ts`, `updateViaCache: 'none'`; Kit's own registration is off). A first install is quiet. A later version waits; every tab it would replace shows "A new version of Quotato is ready." with Reload. Reload in any tab activates it, and then each tab reloads once its saves are in. A tab holding a write the browser refused keeps showing Reload instead, so the reload can't lose it. A backup being restored on Start holds the reload too (`hold`).

## The host

- Serve `service-worker.js` with `Cache-Control: no-cache`, or at least not as immutable, so browsers see a new release.
- The kill switch, for a release that breaks the app offline: copy `sw-kill.js` over `service-worker.js` and deploy. It takes over at once and deletes Quotato's caches; each tab reloads onto the network once its saves are in. It has no fetch handler, so it stays registered harmlessly (pages registering it again change nothing, no reload loop) until the next release replaces it.

## Tested

`e2e/offline.test.ts`, Chromium only: a project reopens offline and reads, captures, checks and exports, and a source pasted offline is looked up once the network is back; an update waits for Reload, then reloads each tab but one holding a refused write; the kill switch, deployed over a copy of the build, empties the caches without a reload loop. Every other test blocks service workers, so they don't each install the app. Firefox's and WebKit's service workers aren't covered: the harness couldn't drive them (the V8 spike).
