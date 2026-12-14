import { defineConfig, devices } from '@playwright/test';

/** The instant the end-to-end tests hold the village at: twenty minutes into the demo village's last seeded hour. */
export const E2E_NOW = '2026-12-10T12:20:00Z';
/** Where the local server writes the contact form's messages instead of emailing them (D-073). */
export const E2E_CONTACT_OUTBOX = '.data/e2e/contact-outbox.jsonl';
const PORT = 4173;

// End-to-end tests (MODELORA.md 11.2): the built viewer and the viewer API on this machine,
// reading the demo village. No test here touches the network beyond this machine.
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: '.data/e2e-results',
  snapshotPathTemplate: 'tests/e2e/snapshots/{arg}{ext}',
  fullyParallel: false,
  workers: 1,
  forbidOnly: process.env.CI !== undefined,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000, toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: 'disabled' } },
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://127.0.0.1:${String(PORT)}`,
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    timezoneId: 'UTC',
    locale: 'en-GB',
    trace: 'retain-on-failure',
  },
  webServer: {
    // Building, and seeding the demo village the first time, take a few minutes on a slow machine.
    command: `pnpm --filter @modelora/viewer build && pnpm exec node scripts/serve.ts --port ${String(PORT)} --now ${E2E_NOW} --contact-outbox ${E2E_CONTACT_OUTBOX}`,
    url: `http://127.0.0.1:${String(PORT)}/api/v1/manifest`,
    reuseExistingServer: false,
    timeout: 600_000,
    stdout: 'pipe',
  },
});
