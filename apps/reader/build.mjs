// Builds the reader and the PDF.js worker as classic IIFE scripts into the app's static files, and copies
// the PDF.js assets the app serves over the port. Classic, not module: a module script or module worker
// in an opaque origin needs CORS (decision 0005).
import { createHash } from 'node:crypto';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { build } from 'vite';

const OUT = '../web/static/reader';
const lib = (entry, fileName, emptyOutDir) => ({
  configFile: false,
  publicDir: emptyOutDir ? 'public' : false,
  logLevel: 'warn',
  build: {
    outDir: OUT,
    emptyOutDir,
    minify: true,
    lib: { entry, formats: ['iife'], name: 'reader', fileName: () => fileName },
  },
});
await build(lib('src/main.ts', 'reader.js', true));
await build(lib('node_modules/pdfjs-dist/build/pdf.worker.mjs', 'pdf.worker.js', false));
for (const dir of ['cmaps', 'standard_fonts', 'wasm']) {
  cpSync(`node_modules/pdfjs-dist/${dir}`, `${OUT}/pdfjs/${dir}`, { recursive: true });
}
cpSync('node_modules/pdfjs-dist/LICENSE', `${OUT}/pdfjs/LICENSE`);
// The app inlines the reader (decision 0016) and allows its script and style by these hashes.
const hash = (file) =>
  `sha256-${createHash('sha256')
    .update(readFileSync(`${OUT}/${file}`))
    .digest('base64')}`;
writeFileSync(`${OUT}/hashes.json`, JSON.stringify({ script: hash('reader.js'), style: hash('reader.css') }));
