#!/usr/bin/env node
// CLI: watch audio sessions for a while and report. Exit code 0 silent, 1 sound heard (peak > threshold), 2 inconclusive.
//   node scripts/silent-meter.mjs --root-pid 1234 --seconds 30
//   node scripts/silent-meter.mjs --pids 12,34 --until-file stop.flag
//   node scripts/silent-meter.mjs --all --seconds 5          (diagnostics: every session on the machine)
//   node scripts/silent-meter.mjs --command "npx playwright test"   (watch the command's process tree until it ends; exit code = worst of both)
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { startMeter, exitCodeOf } from '../src/meter.mjs';

const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const flag = (k) => argv.includes(k);
if (flag('--help') || argv.length === 0) {
  console.log('usage: silent-meter (--root-pid N | --pids N,N | --all | --command "<cmd>") [--seconds S | --until-file F] [--threshold P] [--interval-ms MS] [--json]');
  process.exit(argv.length === 0 ? 2 : 0);
}

const opts = { intervalMs: Number(opt('--interval-ms') ?? 50), threshold: Number(opt('--threshold') ?? 0) };
let cmdChild = null;
if (opt('--command')) {
  cmdChild = spawn(opt('--command'), { shell: true, stdio: 'inherit' });
  opts.rootPid = cmdChild.pid;
} else if (flag('--all')) opts.all = true;
else if (opt('--pids')) opts.pids = opt('--pids').split(',').map(Number);
else if (opt('--root-pid')) opts.rootPid = Number(opt('--root-pid'));
else { console.error('give --root-pid, --pids, --all or --command'); process.exit(2); }

const meter = await startMeter(opts);
let cmdCode = 0;
if (cmdChild) cmdCode = await new Promise((r) => cmdChild.on('close', (c) => r(c ?? 1)));
else if (opt('--until-file')) { const f = opt('--until-file'); while (!existsSync(f)) await new Promise((r) => setTimeout(r, 200)); }
else await new Promise((r) => setTimeout(r, Number(opt('--seconds') ?? 10) * 1000));
const report = await meter.stop();
console.log(flag('--json') ? JSON.stringify(report, null, 2) : `${report.verdict}: ${report.reason}`);
process.exit(Math.max(exitCodeOf(report), cmdCode ? 3 : 0));
