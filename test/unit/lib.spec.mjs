import { test, expect } from '@playwright/test';
import { silentWavBytes, silentWavDataUrl } from '../../src/silent-wav.mjs';
import { parseEvents, buildReport, exitCodeOf, assertSilent } from '../../src/meter-lib.mjs';
import { engineOf, mutedLaunchOptions, mutedProject, muteConfig, findUnmutedProjects } from '../../src/playwright.mjs';
import playwrightConfig from '../../playwright.config.mjs';

test('silent wav is a valid PCM file with every sample at the midpoint', () => {
  const b = silentWavBytes(4000);
  expect(b.length).toBe(4044);
  expect(b.toString('ascii', 0, 4)).toBe('RIFF');
  expect(b.readUInt32LE(4)).toBe(36 + 4000);
  expect(b.toString('ascii', 8, 16)).toBe('WAVEfmt ');
  expect(b.readUInt32LE(40)).toBe(4000);
  expect(b.subarray(44).every((x) => x === 128)).toBe(true);
  expect(silentWavDataUrl()).toMatch(/^data:audio\/wav;base64,UklGR/);
});

test('meter report: silent, sound, inconclusive', () => {
  const sum = (o) => ({ event: 'summary', devices: 1, samples: 100, sessions: [], ...o });
  const silent = buildReport([{ event: 'ready' }, sum({ sessions: [{ pid: 1, name: 'a.exe', maxPeak: 0, samples: 100 }] })]);
  expect(silent.verdict).toBe('silent');
  expect(exitCodeOf(silent)).toBe(0);
  expect(() => assertSilent(silent)).not.toThrow();

  const sound = buildReport([sum({ sessions: [{ pid: 7, name: 'WebKitWebProcess.exe', maxPeak: 0.74, samples: 9 }] })]);
  expect(sound.verdict).toBe('sound');
  expect(sound.offenders[0].pid).toBe(7);
  expect(exitCodeOf(sound)).toBe(1);
  expect(() => assertSilent(sound)).toThrow(/0\.74/);

  // a hit with no summary (meter killed) still counts as sound
  expect(buildReport([{ event: 'hit', pid: 3, name: 'x', peak: 0.2 }]).verdict).toBe('sound');
  // a single session serialised as an object by PowerShell
  expect(buildReport([sum({ sessions: { pid: 1, name: 'a', maxPeak: 0.5, samples: 1 } })]).verdict).toBe('sound');
  // threshold
  expect(buildReport([sum({ sessions: [{ pid: 1, name: 'a', maxPeak: 0.01, samples: 1 }] })], { threshold: 0.05 }).verdict).toBe('silent');

  for (const events of [[], [sum({ devices: 0 })], [sum({ samples: 0 })]]) {
    const r = buildReport(events);
    expect(r.verdict).toBe('inconclusive');
    expect(exitCodeOf(r)).toBe(2);
    expect(() => assertSilent(r)).toThrow();
    expect(() => assertSilent(r, { allowInconclusive: true })).not.toThrow();
  }
});

test('parseEvents ignores noise and partial lines', () => {
  const ev = parseEvents('garbage\n{"event":"ready"}\r\n{"event":"hit","pid":1\n{"x":1}\n{"event":"summary","devices":1}\n');
  expect(ev.map((e) => e.event)).toEqual(['ready', 'summary']);
});

test('config helpers mute each engine and keep existing options', () => {
  expect(engineOf({})).toBe('chromium');
  expect(engineOf({ browserName: 'webkit' })).toBe('webkit');
  expect(engineOf({ defaultBrowserType: 'firefox' })).toBe('firefox');
  expect(mutedLaunchOptions('chromium', { args: ['--x'] }).args).toEqual(['--x', '--mute-audio']);
  expect(mutedLaunchOptions('chromium', { args: ['--mute-audio'] }).args).toEqual(['--mute-audio']); // idempotent
  expect(mutedLaunchOptions('firefox', { firefoxUserPrefs: { a: 1 } }).firefoxUserPrefs).toEqual({ a: 1, 'media.volume_scale': '0.0' });
  expect(mutedLaunchOptions('webkit', { headless: true })).toEqual({ headless: true });
  const cfg = muteConfig({ projects: [{ name: 'c', use: { channel: 'chrome' } }, { name: 'f', use: { browserName: 'firefox' } }] });
  expect(findUnmutedProjects(cfg)).toEqual([]);
  expect(findUnmutedProjects({ projects: [{ name: 'c', use: { channel: 'chrome' } }, { name: 'f', use: { browserName: 'firefox' } }] })).toHaveLength(2);
  expect(mutedProject({ name: 'w', use: { browserName: 'webkit' } }).use.launchOptions).toEqual({});
});

test("this repository's own Playwright config launches every engine muted", () => {
  expect(findUnmutedProjects(playwrightConfig)).toEqual([]);
});

test('in-page mute leaves OfflineAudioContext destinations alone (offline renders never reach a device)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../../src/in-page-mute.mjs', import.meta.url), 'utf8');
  expect(src).toMatch(/instanceof OfflineAudioContext/);
  expect(src.match(/instanceof Dest && !isOffline\(this\)/g)).toHaveLength(2); // connect and disconnect
});
