// Pure helpers for the peak meter's output (no I/O, no Windows needed): parsing and the silence verdict.

/** Parse the meter's JSON lines; lines that are not JSON objects are ignored. */
export function parseEvents(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try {
      const o = JSON.parse(t);
      if (o && typeof o === 'object' && typeof o.event === 'string') out.push(o);
    } catch { /* partial line */ }
  }
  return out;
}

const asArray = (x) => (Array.isArray(x) ? x : x == null ? [] : [x]); // PowerShell may emit a single-element array as an object

/**
 * Turn the events into a verdict.
 *   'silent'       a device was observed and no watched session ever exceeded the threshold
 *   'sound'        some watched session had a peak above the threshold (a hit event counts even without a summary)
 *   'inconclusive' no summary, no active render device, or no samples: silence is NOT proven
 * Sessions with a peak of exactly 0 are normal (a muted browser may open no session at all; an idle one reads 0).
 * @param {object[]} events
 * @param {{ threshold?: number }} [opts]
 */
export function buildReport(events, opts = {}) {
  const threshold = opts.threshold ?? 0;
  const summary = [...events].reverse().find((e) => e.event === 'summary');
  const sessions = new Map();
  for (const s of asArray(summary?.sessions)) sessions.set(s.pid, { pid: s.pid, name: s.name ?? '', maxPeak: Number(s.maxPeak) || 0, samples: s.samples ?? 0 });
  for (const h of events.filter((e) => e.event === 'hit')) {
    const cur = sessions.get(h.pid) ?? { pid: h.pid, name: h.name ?? '', maxPeak: 0, samples: 0 };
    cur.maxPeak = Math.max(cur.maxPeak, Number(h.peak) || 0);
    sessions.set(h.pid, cur);
  }
  const list = [...sessions.values()];
  const offenders = list.filter((s) => s.maxPeak > threshold);
  const devices = summary?.devices ?? 0;
  const samples = summary?.samples ?? 0;
  let verdict = 'silent';
  let reason = `no watched session above ${threshold} (${samples} samples, ${devices} device(s), ${list.length} session(s) seen)`;
  if (offenders.length) {
    verdict = 'sound';
    reason = 'sound detected: ' + offenders.map((o) => `${o.name || '?'} pid ${o.pid} peak ${o.maxPeak}`).join('; ');
  } else if (!summary || devices === 0 || samples === 0) {
    verdict = 'inconclusive';
    reason = !summary ? 'the meter produced no summary' : devices === 0 ? 'no active render device: silence cannot be measured' : 'the meter took no samples';
  }
  return { verdict, reason, threshold, devices, samples, maxPeak: Math.max(0, ...list.map((s) => s.maxPeak)), sessions: list, offenders };
}

/** Process exit code for a report: 0 silent, 1 sound, 2 inconclusive. */
export function exitCodeOf(report) {
  return report.verdict === 'silent' ? 0 : report.verdict === 'sound' ? 1 : 2;
}

/** Throws unless the report proves silence. `allowInconclusive` accepts a missing device (e.g. a CI box without audio hardware). */
export function assertSilent(report, { allowInconclusive = false } = {}) {
  if (report.verdict === 'silent') return;
  if (report.verdict === 'inconclusive' && allowInconclusive) return;
  throw new Error(`silent-browser-tests: ${report.verdict}: ${report.reason}`);
}
