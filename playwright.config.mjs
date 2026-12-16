import { defineConfig, devices } from '@playwright/test';
import { muteConfig } from './src/playwright.mjs';

// Every project is launch-muted by muteConfig(); WebKit is muted in the page by the fixture (src/fixture.mjs).
// One worker only: the meter watches the worker's process tree.
const projects = [
  { name: 'unit', testMatch: /unit[\\/].*\.spec\.mjs$/ },
  { name: 'chromium', testMatch: /e2e[\\/].*\.spec\.mjs$/, use: { ...devices['Desktop Chrome'], channel: process.env.SILENT_CHROMIUM_CHANNEL ?? 'chrome' } },
  { name: 'webkit', testMatch: /e2e[\\/].*\.spec\.mjs$/, use: { ...devices['Desktop Safari'] } },
];
// Firefox needs `npx playwright install firefox`; enable with SILENT_FIREFOX=1.
if (process.env.SILENT_FIREFOX) projects.push({ name: 'firefox', testMatch: /e2e[\\/].*\.spec\.mjs$/, use: { ...devices['Desktop Firefox'] } });

export default defineConfig(muteConfig({
  testDir: './test',
  workers: 1,
  reporter: [['list']],
  projects,
}));
