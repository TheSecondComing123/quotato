import { defineConfig } from 'vitest/config';
// Regenerates the precompiled CSL styles so tests never run stale output.
import './scripts/gen-styles.mjs';
import './scripts/gen-schema.mjs';

export default defineConfig({ test: { include: ['packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts'] } });
