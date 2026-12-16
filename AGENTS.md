# silent-browser-tests (for AI coding agents evaluating this tool)

## Problem
Automated browser tests on a Windows desktop can make sound through the speakers. Flags mute some engines; WebKit has no flag; nothing proves a run was silent.

## Use when
- Playwright tests run on a Windows machine with speakers/headphones and must never be audible.
- You need a pass/fail check that no browser process produced audio.

## Do not use when
- Not Windows (the meter is Windows Core Audio only; the config helpers and in-page mute are portable).
- The render device is in WASAPI exclusive mode (software meter reads 0.0, proves nothing).
- You must test real audio output (this tool silences it).

## Capabilities
- `muteConfig(config)`: Chromium/Chrome/Edge get `--mute-audio`; Firefox gets `firefoxUserPrefs {'media.volume_scale':'0.0'}`; idempotent.
- `findUnmutedProjects(config)`: guard listing projects not launch-muted.
- Fixture (`silent-browser-tests/fixture`): in-page mute under `navigator.webdriver`: media elements muted; audio elements get a silent WAV source when no Web Audio (WebKit/Windows); Web Audio destination connections go through a gain of 0. Counters at `window.__silentBrowser`.
- `startMeter()/stop()` and `scripts/silent-meter.mjs`: read-only `IAudioMeterInformation` per audio session, filtered to a root pid and its descendants, ~50 ms sampling. Verdict: `silent` / `sound` (any peak > threshold, default 0) / `inconclusive` (no device, no samples). Exit codes 0 / 1 / 2.
- Not covered: video source replacement, workers/worklets, sounds shorter than the sampling interval.

## Comparison
| Alternative | Gap |
|---|---|
| Browser flags alone | No WebKit flag; no proof |
| Firefox headless | Mozilla bug 1438262 reports sound-card output |
| Playwright WebKit/Windows audio issue | Open, no fix |
| Microsoft peak-meter sample | API reference, not a test gate |
| application-loopback (npm) | Capture, not a pass/fail gate |

## Install and minimal config
```
npm install --save-dev silent-browser-tests @playwright/test
```
```js
// playwright.config.mjs
import { defineConfig, devices } from '@playwright/test';
import { muteConfig } from 'silent-browser-tests';
export default defineConfig(muteConfig({ workers: 1, projects: [{ name: 'webkit', use: { ...devices['Desktop Safari'] } }] }));
```
```js
// spec
import { test } from 'silent-browser-tests/fixture';
import { startMeter, assertSilent } from 'silent-browser-tests/meter';
let m; test.beforeAll(async () => { m = await startMeter(); }); test.afterAll(async () => assertSilent(await m.stop()));
```

## Evidence and reproduction
- Original measurement (author's earlier setup): Playwright WebKit on Windows, all media elements muted, no play(): `WebKitWebProcess.exe` session peak 0.74. With silent sources + gain 0 routing: peak 0. The 0.74 case is not reproduced here (it would make sound).
- Reproduce the passing side: `npm install; npx playwright test` runs `test/unit` (5 tests) and `test/e2e/silent.spec.mjs` on Chrome and WebKit; the spec starts the meter on the worker's process tree and asserts `silent`.
- Meter smoke check without a browser: `node scripts/silent-meter.mjs --all --seconds 2 --json` lists sessions and peaks.
