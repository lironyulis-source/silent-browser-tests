// Example: proves BOTH halves on whatever engine the project runs.
//  1. the in-page hooks ran (counters, no audio needed);
//  2. the per-process meter watched this worker's browser processes for the whole run and read peak 0.
// Nothing here can reach the speakers: the oscillator sits behind its own gain of 0 and the audio element's file is silence.
// The test proves the wiring; for your own app the same meter is the proof that nothing is audible.
import { test, expect, mutedCounters } from '../../src/fixture.mjs';
import { startMeter, assertSilent, isMeterSupported } from '../../src/meter.mjs';
import { silentWavDataUrl } from '../../src/silent-wav.mjs';

let meter;
test.beforeAll(async () => { if (isMeterSupported()) meter = await startMeter({ rootPid: process.pid }); });
test.afterAll(async () => {
  if (!meter) return;
  const report = await meter.stop();
  console.log(`meter: ${report.verdict} - ${report.reason}`);
  assertSilent(report, { allowInconclusive: !!process.env.SILENT_ALLOW_INCONCLUSIVE });
});

test('the page makes sound the normal way and every path is covered', async ({ page, browserName }) => {
  const url = silentWavDataUrl();
  await page.goto('about:blank');
  await page.setContent('<body>silent</body>');
  const result = await page.evaluate(async (wav) => {
    const out = { srcReadback: null, hasWebAudio: typeof AudioContext !== 'undefined' };
    if (out.hasWebAudio) {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const own = ctx.createGain();
      own.gain.value = 0; // belt and braces: this test never relies on the hook for safety
      osc.connect(own);
      own.connect(ctx.destination);
      osc.start();
    }
    const a = new Audio(wav);
    out.srcReadback = a.src;
    a.muted = false;
    out.mutedReadback = a.muted;
    await a.play().catch(() => {});
    return out;
  }, url);

  const c = await mutedCounters(page);
  expect(c, 'the in-page mute is installed (navigator.webdriver is true)').not.toBeNull();
  expect(c.media).toBe(true);
  expect(c.mutedPlays, 'play() went through the mute').toBeGreaterThan(0);
  expect(result.mutedReadback, 'the page still reads back what it wrote').toBe(false);
  if (c.webAudio) {
    expect(c.sinkConnects, 'the connection to the speakers went through the silent gain').toBeGreaterThan(0);
  } else {
    expect(c.silentMedia, `${browserName}: no Web Audio, so audio elements get a silent source`).toBe(true);
    expect(c.silentSources).toBeGreaterThan(0);
    expect(result.srcReadback).toBe(url);
  }
  await page.waitForTimeout(1500); // give the meter time to sample the sessions
});
