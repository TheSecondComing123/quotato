import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  // Only offline.test.ts runs the service worker; elsewhere a fresh context would install all of Quotato every test.
  use: { baseURL: 'http://localhost:4173', serviceWorkers: 'block' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, grepInvert: /@timing/ },
    // H2 (plan M3 step 6), the V0 shell, V1 Start, V2 URLs, V8 Print and V9's sample run in all three engines; the rest of the suite is Chromium only.
    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
      testMatch:
        /(anchoring|axe|backup|bibliography|clip|flow|imports|notes|print|reader|sample|shell|start|urls)\.test\.ts/,
    },
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
      testMatch:
        /(anchoring|axe|backup|bibliography|clip|flow|imports|notes|print|reader|sample|shell|start|urls)\.test\.ts/,
    },
    // Timing gates run alone, after everything else: parallel workers skew the lateness numbers.
    {
      name: 'timing',
      use: { ...devices['Desktop Chrome'] },
      grep: /@timing/,
      workers: 1, // the two timing tests must not run at the same time either
      dependencies: ['chromium', 'firefox', 'webkit'],
    },
  ],
  webServer: [
    { command: 'pnpm build && pnpm --filter web preview --port 4173 --strictPort', port: 4173 },
    // The same build as plain files: no rewrites and no extension guessing, the least a static host does
    // (decision 0011). Its 404 until the build lands keeps Playwright waiting.
    {
      command: 'python3 -m http.server 4175 --bind 127.0.0.1 --directory apps/web/build',
      url: 'http://127.0.0.1:4175/',
    },
  ],
});
