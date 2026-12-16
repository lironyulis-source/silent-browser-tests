# silent-browser-tests

Silent browser tests on Windows: mute Chromium, Firefox and WebKit under Playwright, and **prove** the run was silent by measuring every browser process's audio session.

## What it does

Three parts that work together in one test run:

1. **Config helpers** (`src/playwright.mjs`) mute the engines at launch, once, in `playwright.config`, not per test:
   Chromium / Chrome / Edge get `--mute-audio`; Firefox gets `firefoxUserPrefs: { 'media.volume_scale': '0.0' }`.
2. **An in-page mute** (`src/in-page-mute.mjs`, installed by the fixture in `src/fixture.mjs`) covers WebKit, which has no mute flag.
   It runs only when `navigator.webdriver` is true: media elements are muted, audio elements get a silent WAV (`data:` URL) as their native source
   when the engine has no Web Audio, and every Web Audio connection to the speakers is routed through a gain of 0.
3. **A read-only peak meter** (`scripts/meter.ps1` + `src/meter.mjs`) reads `IAudioMeterInformation` for every audio session on the active render
   devices, keeps the sessions that belong to your test process and its descendants (the browsers), and fails if any peak is above 0.

In a run: start the meter on the test worker, run your tests (launch flags + in-page mute keep it silent), stop the meter, assert the verdict is `silent`.
The meter never plays, opens or changes an audio stream. It proves silence by measurement, never by listening.

## Install

Windows only (the meter uses Windows Core Audio; Windows PowerShell 5.1 and Node 18+).

```
npm install --save-dev silent-browser-tests @playwright/test
```

(Not yet published to npm; until then use the repository folder as a local dependency.)

## Usage

```js
// playwright.config.mjs
import { defineConfig, devices } from '@playwright/test';
import { muteConfig } from 'silent-browser-tests';

export default defineConfig(muteConfig({
  workers: 1,
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chrome' } }, // --mute-audio added
    { name: 'firefox',  use: { ...devices['Desktop Firefox'] } },                   // media.volume_scale 0.0 added
    { name: 'webkit',   use: { ...devices['Desktop Safari'] } },                    // muted in the page by the fixture
  ],
}));
```

```js
// my.spec.mjs: use the fixture's `test` so every context gets the in-page mute before any page script runs
import { test, expect } from 'silent-browser-tests/fixture';
import { startMeter, assertSilent } from 'silent-browser-tests/meter';

let meter;
test.beforeAll(async () => { meter = await startMeter(); });          // watches process.pid and its descendants
test.afterAll(async () => assertSilent(await meter.stop()));           // throws on sound or inconclusive

test('my page', async ({ page }) => { /* ... */ });
```

Per engine:

| Engine | Muted by | Where |
|---|---|---|
| Chromium, Chrome, Edge | `--mute-audio` | `muteConfig` / `mutedLaunchOptions('chromium')` |
| Firefox | `firefoxUserPrefs { 'media.volume_scale': '0.0' }` | `muteConfig` / `mutedLaunchOptions('firefox')` |
| WebKit | in-page mute under `navigator.webdriver` | fixture (`silent-browser-tests/fixture`) |

If you launch a browser yourself (outside Playwright Test), pass the same flags, e.g. `chromium.launch({ args: ['--mute-audio'] })`, and call
`page.addInitScript(...initScriptArgs())` for WebKit. `findUnmutedProjects(config)` lists any project that is not launch-muted (useful as a guard test).

The meter also works standalone:

```
node scripts/silent-meter.mjs --command "npx playwright test"      # watch the command's process tree; exit 0 silent / 1 sound / 2 inconclusive / 3 command failed
node scripts/silent-meter.mjs --root-pid 1234 --seconds 30 --json
node scripts/silent-meter.mjs --all --seconds 5                    # diagnostics: every session on the machine
```

## The measured WebKit caveat

On Playwright WebKit for Windows, muting the media elements is **not** enough. In the original setup (where this was found), with every element muted and no `play()`
call, `WebKitWebProcess.exe` still held an audio session with a peak of 0.74. That engine has no Web Audio there, so the in-page mute never loads the real
media at all: audio elements get a silent WAV as their source (`.src` still reads back the page's own URL). With that and the gain-0 routing the meter read peak 0.
This repository does not reproduce the 0.74 reading (doing so would play sound); it ships the fix and the meter that would catch a regression.
Limits: `<video>` elements are muted, but their source is not replaced (that would break the picture); audio in workers or worklets is not covered by the page hook; `OfflineAudioContext` is deliberately left alone (it renders to a buffer and never reaches a device, so offline renders keep their signal).

## Meter caveats

- **Exclusive mode:** a software meter reads 0.0 for a device that an application opened in WASAPI exclusive mode (the stream bypasses the shared mixer).
  A silent verdict then means nothing for that device. Turn exclusive mode off for the render devices you test on.
- **No device:** with no active render device the verdict is `inconclusive`, not `silent` (`assertSilent` throws unless `allowInconclusive`).
- **0 is normal:** a muted browser may open no audio session at all, or hold one with peak 0. Both read as silent.
- **Sampling:** the peak is read about every 50 ms (`intervalMs`); a sound shorter than that can fall between samples.
- **Process scope:** only sessions of your process and its descendants count, so your own other browsers are never blamed.
  Run one worker so the process tree is the one you mean.
- The example test uses a silent source and a gain of 0 on purpose, so it proves the wiring without any chance of sound. For your own app the meter is the proof.

## How to run the example test

```
npm install
npx playwright test                 # unit + chromium (Chrome channel) + webkit (needs `npx playwright install webkit`)
SILENT_FIREFOX=1 npx playwright test --project=firefox   # needs `npx playwright install firefox`
```

Browser tests should run one at a time (workers: 1).

## Built on

- Public Chromium and Firefox switches/preferences (`--mute-audio`, `media.volume_scale`).
- The Microsoft Core Audio API (`IMMDeviceEnumerator`, `IAudioSessionManager2`, `IAudioSessionControl2`, `IAudioMeterInformation`), as documented by Microsoft;
  the meter is written from that documentation. COM interface declarations follow the documented IIDs and method order.
- Playwright's launch options and `addInitScript`.

No third-party code was copied.

## How it compares

| Alternative | Gap it leaves |
|---|---|
| Browser flags alone | No WebKit flag; no proof that anything is silent |
| Firefox headless | Mozilla bug 1438262 reports it still reaching the sound card |
| Playwright WebKit on Windows audio issue | Open, no fix |
| Microsoft peak-meter sample | An API reference, not a test gate |
| application-loopback (npm) | Captures audio; not a pass/fail silence gate |

What this adds: all three engines muted, plus per-process measured proof of silence, plus a pass/fail gate.
Evidence: on WebKit / Windows, muting media elements alone still gave peak 0.74 from `WebKitWebProcess`; the full setup gives peak 0
(the repository's example test passes with the meter reading 0 on Chromium and WebKit; Firefox is supported by the config helper and unit-tested, but the example test was not run on Firefox here).

Prior art: browser flags exist, but no tool was found that mutes all three engines and proves silence per process.

## License

MIT. See `LICENSE`.
