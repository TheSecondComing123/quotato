// Builds the reader and the PDF.js worker as classic IIFE scripts into the app's static files, and copies
// the PDF.js assets the app serves over the port. Classic, not module: a module script or module worker
// in an opaque origin needs CORS (decision 0005).
import { cpSync } from 'node:fs';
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
