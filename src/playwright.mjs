// Playwright config helpers: mute all three engines globally, in the config, not per test.
//   Chromium / Edge / Chrome : --mute-audio launch flag
//   Firefox                  : firefoxUserPrefs { 'media.volume_scale': '0.0' }
//   WebKit                   : no flag exists; the in-page mute (see in-page-mute.mjs, installed by the fixture)
// Pure functions over plain config objects; nothing here starts a browser.

export const MUTE_AUDIO_ARG = '--mute-audio';
export const FIREFOX_MUTE_PREFS = Object.freeze({ 'media.volume_scale': '0.0' });

/** @returns {'chromium'|'firefox'|'webkit'} the engine a project's `use` block selects */
export function engineOf(use = {}) {
  if (use.browserName) return use.browserName;
  if (use.defaultBrowserType) return use.defaultBrowserType;
  return 'chromium'; // Playwright's default; channel 'chrome' / 'msedge' are Chromium too
}

/** Launch options with the engine's mute applied; existing args / prefs are kept. */
export function mutedLaunchOptions(engine, launchOptions = {}) {
  if (engine === 'chromium') {
    const args = launchOptions.args ?? [];
    return { ...launchOptions, args: args.includes(MUTE_AUDIO_ARG) ? args : [...args, MUTE_AUDIO_ARG] };
  }
  if (engine === 'firefox') {
    return { ...launchOptions, firefoxUserPrefs: { ...(launchOptions.firefoxUserPrefs ?? {}), ...FIREFOX_MUTE_PREFS } };
  }
  return { ...launchOptions }; // webkit: nothing to set at launch
}

/** One project (or the top-level `use`) with launch-level mute applied. */
export function mutedProject(project) {
  const use = project.use ?? {};
  return { ...project, use: { ...use, launchOptions: mutedLaunchOptions(engineOf(use), use.launchOptions) } };
}

/**
 * Whole config: every project muted. A project with no `browserName` is Chromium. Projects with no browser at all
 * (e.g. a unit-test project selected by `testMatch` only) get a harmless extra launch option that is never used.
 * @param {import('@playwright/test').PlaywrightTestConfig} config
 */
export function muteConfig(config) {
  const out = { ...config };
  if (config.projects) out.projects = config.projects.map(mutedProject);
  else out.use = mutedProject({ use: config.use }).use;
  return out;
}

/** Problems found in a config: every project must be launch-muted (WebKit is muted by the fixture, not by the config). */
export function findUnmutedProjects(config) {
  const list = config.projects ?? [{ name: '(default)', use: config.use }];
  const bad = [];
  for (const p of list) {
    const use = p.use ?? {};
    const engine = engineOf(use);
    const lo = use.launchOptions ?? {};
    if (engine === 'chromium' && !(lo.args ?? []).includes(MUTE_AUDIO_ARG)) bad.push(`${p.name ?? '?'}: chromium without ${MUTE_AUDIO_ARG}`);
    if (engine === 'firefox' && lo.firefoxUserPrefs?.['media.volume_scale'] !== '0.0') bad.push(`${p.name ?? '?'}: firefox without media.volume_scale 0.0`);
  }
  return bad;
}
