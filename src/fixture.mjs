// Drop-in replacement for `test` / `expect` from @playwright/test: every browser context gets the in-page mute before any page script runs.
//   import { test, expect, mutedCounters } from 'silent-browser-tests/fixture';
import { test as base, expect } from '@playwright/test';
import { initScriptArgs } from './in-page-mute.mjs';

export const test = base.extend({
  context: async ({ context }, use) => {
    await context.addInitScript(...initScriptArgs());
    await use(context);
  },
});

/** The in-page counters, or null when the mute is not installed (e.g. navigator.webdriver was false). */
export async function mutedCounters(page) {
  return page.evaluate(() => window.__silentBrowser ?? null);
}

export { expect };
