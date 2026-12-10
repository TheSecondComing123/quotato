import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  use: { baseURL: 'http://localhost:4173' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, grepInvert: /@timing/ },
    // H2 runs in all three engines (plan M3 step 6); the rest of the suite is Chromium only.
    { name: 'firefox', use: { ...devices['Desktop Firefox'] }, testMatch: /(anchoring|backup|flow)\.test\.ts/ },
    { name: 'webkit', use: { ...devices['Desktop Safari'] }, testMatch: /(anchoring|backup|flow)\.test\.ts/ },
    // Timing gates run alone, after everything else: parallel workers skew the lateness numbers.
    {
      name: 'timing',
      use: { ...devices['Desktop Chrome'] },
      grep: /@timing/,
      workers: 1, // the two timing tests must not run at the same time either
      dependencies: ['chromium', 'firefox', 'webkit'],
    },
  ],
  webServer: { command: 'pnpm build && pnpm --filter web preview --port 4173 --strictPort', port: 4173 },
});
