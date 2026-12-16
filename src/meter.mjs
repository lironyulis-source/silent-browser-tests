// Node wrapper around scripts/meter.ps1 (read-only Windows audio-session peak meter).
//   const m = await startMeter({ rootPid: process.pid });   // watch this process and every descendant (the browsers)
//   ... run the browser work ...
//   const report = await m.stop();  assertSilent(report);
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEvents, buildReport } from './meter-lib.mjs';

export { parseEvents, buildReport, assertSilent, exitCodeOf } from './meter-lib.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'meter.ps1');

export const isMeterSupported = () => process.platform === 'win32';

/**
 * @param {{ rootPid?: number, pids?: number[], all?: boolean, intervalMs?: number, threshold?: number, powershell?: string }} [opts]
 *   default: watch process.pid and its descendants. `all` watches every session on the machine (diagnostics).
 */
export async function startMeter(opts = {}) {
  if (!isMeterSupported()) throw new Error('silent-browser-tests meter: Windows only');
  const dir = mkdtempSync(join(tmpdir(), 'silent-meter-'));
  const stopFile = join(dir, 'stop');
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-IntervalMs', String(opts.intervalMs ?? 50), '-StopFile', stopFile, '-WatchPid', String(process.pid)];
  if (opts.all) args.push('-All');
  else if (opts.pids?.length) args.push('-Pids', opts.pids.join(','));
  if (!opts.all && (opts.rootPid ?? (opts.pids?.length ? 0 : process.pid)) > 0) args.push('-RootPid', String(opts.rootPid ?? process.pid));
  const child = spawn(opts.powershell ?? 'powershell.exe', args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  const exited = new Promise((res) => child.on('close', res));
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('meter did not start in 30 s: ' + err)), 30_000);
    const poll = setInterval(() => { if (out.includes('"ready"')) { clearTimeout(t); clearInterval(poll); res(); } }, 50);
    exited.then(() => { clearTimeout(t); clearInterval(poll); rej(new Error('meter exited early: ' + (err || out))); });
  });
  let report = null;
  return {
    pid: child.pid,
    /** Stop the meter (it finishes its summary) and return the verdict report. Safe to call twice. */
    async stop() {
      if (report) return report;
      writeFileSync(stopFile, '1');
      const timer = setTimeout(() => child.kill(), 15_000); // our own child only
      await exited;
      clearTimeout(timer);
      rmSync(dir, { recursive: true, force: true });
      report = buildReport(parseEvents(out), { threshold: opts.threshold ?? 0 });
      if (err.trim()) report.stderr = err.trim();
      return report;
    },
  };
}
