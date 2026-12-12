import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, loadEnv } from 'vite';
// The reader is an inline srcdoc document (decision 0016), so it works offline. It keeps this policy as well as its
// own: its script and style are allowed here by the hashes its build wrote, with the wasm and blob worker PDF.js needs.
import reader from './static/reader/hashes.json' with { type: 'json' };

export default defineConfig(({ mode }) => {
  // apps/server's /meta, set at build time; the default is the local stack (apps/server/README.md).
  const meta = (loadEnv(mode, '.', 'PUBLIC_').PUBLIC_META_ORIGIN ??
    'http://127.0.0.1:8787') as `${string}://${string}.${string}`;
  return {
    define: { 'import.meta.env.PUBLIC_META_ORIGIN': JSON.stringify(meta) },
    plugins: [
      sveltekit({
        adapter: adapter(),
        serviceWorker: { register: false }, // lib/update.svelte.ts registers it
        // D17: connect-src lists only the lookup hosts measured in S1b and M1 (mEDRA), and /meta. The static host
        // sends `frame-ancestors 'self'` as a header (decision 0005); a meta CSP can't carry it.
        csp: {
          mode: 'hash',
          directives: {
            'default-src': ['self'],
            'script-src': ['self', reader.script as `sha256-${string}`, 'wasm-unsafe-eval'],
            'style-src': ['self', reader.style as `sha256-${string}`],
            'worker-src': ['self', 'blob:'],
            'connect-src': [
              'self',
              'https://api.crossref.org',
              'https://doi.org',
              'https://data.crosscite.org',
              'https://data.medra.org',
              'https://openlibrary.org',
              meta,
            ],
            'frame-src': ['self'],
            'img-src': ['self', 'data:', 'blob:'],
            'object-src': ['none'],
            'base-uri': ['none'],
            'form-action': ['none'],
          },
        },
      }),
    ],
  };
});
