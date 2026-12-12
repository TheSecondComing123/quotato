# 0016 The reader as an inline document

Status: accepted

## Why

V8 makes the app work offline through a service worker. A sandboxed frame without `allow-same-origin` isn't controlled by the app's service worker: offline, Chromium leaves `/reader/` unloaded (measured in the V8 spike with `Cache-Control: no-store`; a passing run before that came from the HTTP cache). So the reader can't be a page the frame loads.

## What changed

- The frame gets `srcdoc`, written by the app: the reader's built `reader.js` and `reader.css`, fetched by the app (and so cached by its service worker), inlined. Still `sandbox="allow-scripts"`, still an opaque origin; the guard (`self.origin !== 'null'` refuses to run) is unchanged.
- The reader build writes `static/reader/hashes.json`, the sha256 of `reader.js` and `reader.css`. The document's own policy allows exactly those: `default-src 'none'; script-src '<script hash>' 'wasm-unsafe-eval'; worker-src blob:; style-src '<style hash>'`. No network, no storage.
- A `srcdoc` document also keeps the app's policy, so the app's policy adds the same two hashes, `'wasm-unsafe-eval'` and `worker-src blob:`.
- The reader no longer knows the app's origin from its URL (it's `about:srcdoc`). The app writes it into the document (`<meta name="app-origin">`); the reader still takes the port only from its parent with that origin, and the app still gives it only to this frame with origin `null`.
- `/reader/index.html` is gone. `pnpm check` builds the reader first, since the app's config reads its hashes.

## What it costs

The app's own policy now allows wasm compilation and blob workers. Both only help script that `script-src` already admits (the app's own files and two hashes), so an injected script still can't run. A same-origin shell document holding the reader's policy would keep them out of the app's, at the price of a relay hop for the port and another document to keep in step; declined in the V8 plan critique (reader-csp-scope), and the owner can ask for it.
