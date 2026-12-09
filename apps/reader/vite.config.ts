import { defineConfig } from 'vite';

// Classic IIFE script: a module script in an opaque-origin frame needs CORS (decision 0005).
export default defineConfig({
  build: {
    outDir: '../web/static/reader',
    emptyOutDir: true,
    lib: { entry: 'src/main.ts', formats: ['iife'], name: 'reader', fileName: () => 'reader.js' },
  },
});
