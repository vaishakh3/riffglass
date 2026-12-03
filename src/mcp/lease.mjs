import { spawnSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { Diagnostic } from '../diagnostic.mjs';
import { atomic, fileInside, json, parseJson, readProjectFile } from '../project.mjs';

const validPid = pid => Number.isInteger(pid) && pid > 0 && pid <= 0x7fffffff;
export const startToken = /^[\w :+.-]{1,64}$/;
const starts = new Map();

function linuxStat(pid) {
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
  // The command name can contain spaces and parentheses, so fields are counted from its end.
  const fields = stat.slice(stat.lastIndexOf(') ') + 2).split(' ');
  return { state: fields[0], start: fields[19] };
}

// The operating system reuses process IDs. A start time tells a recorded process from a later one with its number.
// Asking Windows starts a shell, so its answers are kept longer.
const startLifetime = process.platform === 'win32' ? 10_000 : 1000;

export function processStart(pid) {
  if (!validPid(pid)) return;
  const cached = starts.get(pid);
  if (cached && (pid === process.pid || Date.now() - cached.at < startLifetime)) return cached.value;
  let value;
  try {
    if (process.platform === 'linux') value = linuxStat(pid).start;
    else if (process.platform === 'win32') {
      // The .NET call needs no module lookup; Get-Process takes over 8 s where a host passes no PSModulePath.
      const listed = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `[System.Diagnostics.Process]::GetProcessById(${pid}).StartTime.ToFileTimeUtc()`], { encoding: 'utf8', timeout: 8000, windowsHide: true });
      if (listed.status === 0) value = listed.stdout.trim();
    } else {
      const listed = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000, env: { PATH: process.env.PATH, LC_ALL: 'C', TZ: 'UTC' } });
      if (listed.status === 0) value = listed.stdout.trim().replace(/\s+/g, ' ');
    }
  } catch { /* A process without a readable start time is identified by its ID alone. */ }
  if (!value || !startToken.test(value)) value = undefined;
  if (starts.size > 256) starts.clear();
  starts.set(pid, { value, at: Date.now() });
  return value;
}

export function liveProcess(pid, started) {
  if (!validPid(pid)) return false;
  try {
    process.kill(pid, 0);
  } catch (error) {
    // An owned job may be inaccessible under a different local account.
    return error.code !== 'ESRCH';
  }
  if (process.platform === 'linux') {
    try {
      if (linuxStat(pid).state === 'Z') return false;
    } catch (error) {
      if (error.code === 'ENOENT') return false;
    }
  }
  if (started !== undefined) {
    const current = processStart(pid);
    if (current !== undefined && current !== started) return false;
  }
  return true;
}

const optionalStart = value => value === undefined || (typeof value === 'string' && startToken.test(value));

const folder = 'build/_mcp-jobs/lease';
const ticketName = /^\d{20}\.json$/;

export function projectLease(root) {
  function tickets() {
    try {
      const directory = resolve(root, folder);
      if (!lstatSync(directory).isDirectory() || fileInside(root, folder) !== directory) {
        throw new Diagnostic('RG415', 'The project lease needs a real directory inside the project.');
      }
      return readdirSync(directory).filter(name => ticketName.test(name)).sort();
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  function latest(name) {
    if (!name) return;
    const path = `${folder}/${name}`;
    if (fileInside(root, path) !== resolve(root, path)) throw new Diagnostic('RG415', 'Invalid project lease path.');
    let record;
    try { record = parseJson(readProjectFile(root, path, 512), path); }
    catch (error) {
      // Tickets are replaced atomically, so unreadable JSON is damage, not a writer mid-save. The next ticket supersedes it.
      if (error.code === 'RG403') return;
      throw error;
    }
    if (record?.format !== 'riffglass.lease/1' || !Number.isSafeInteger(record.owner) || record.owner < 1 ||
        (record.worker !== undefined && (!Number.isSafeInteger(record.worker) || record.worker < 1)) ||
        !optionalStart(record.ownerStart) || !optionalStart(record.workerStart) ||
        typeof record.released !== 'boolean') return;
    return record;
  }

  function acquire() {
    const records = tickets();
    const name = records.at(-1);
    let previous;
    try { previous = latest(name); }
    catch (error) {
      // Another writer may already have advanced this ticket.
      if (error.code === 'RG402') return;
      throw error;
    }
    if (previous && !previous.released && (liveProcess(previous.owner, previous.ownerStart) || liveProcess(previous.worker, previous.workerStart))) return;
    const next = (name ? BigInt(name.slice(0, 20)) + 1n : 1n).toString().padStart(20, '0') + '.json';
    const path = fileInside(root, `${folder}/${next}`, { write: true });
    const claim = { format: 'riffglass.lease/1', owner: process.pid, ownerStart: processStart(process.pid), released: false };
    try { atomic(path, json(claim), 0o600, { exclusive: true }); }
    catch (error) {
      if (error.code === 'EEXIST') return;
      throw error;
    }
    // A delayed contender can recreate a pruned ticket. Only the newest ticket grants entry.
    const current = tickets();
    if (current.at(-1) !== next) {
      rmSync(path, { force: true });
      return;
    }
    for (const old of current.slice(0, -2)) rmSync(resolve(root, folder, old), { force: true });
    return {
      worker(pid) {
        const held = { worker: pid, workerStart: processStart(pid) };
        atomic(path, json({ ...claim, ...held }), 0o600);
        Object.assign(claim, held);
      },
      release() { atomic(path, json({ ...claim, released: true }), 0o600); },
    };
  }
  return { acquire };
}
