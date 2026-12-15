import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Diagnostic } from '../diagnostic.mjs';
import { hash } from '../project.mjs';
import { batchSource, jobInput, validateJob } from '../workspace-input.mjs';
import { artifactPath, compareJobs, historyLimit, interruption, jobHistory, readArtifact, terminal } from './history.mjs';
import { projectLease } from './lease.mjs';

const worker = fileURLToPath(new URL('./job-worker.mjs', import.meta.url));
const maxQueue = 8;
const outputLimit = 1024 * 1024;
const pollMs = 120;
export const artifactLimit = 4 * 1024 * 1024;
const childEnvironment = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'RIFFGLASS_MCP_TOKEN'));

function snapshotArtifacts(root, result) {
  const outputs = result?.format === 'riffglass.batch-report/1' ? [result, ...result.variants.map(variant => variant.delivery)] :
    Array.isArray(result) ? result : [result];
  const paths = [...new Set(outputs.flatMap(item => [
    ...['report', 'specSnapshot', 'output', 'audio', 'manifest', 'object', 'replay'].map(key => item?.[key]),
    ...Object.values(item?.subtitles ?? {}),
    ...Object.values(item?.stems ?? {}),
  ])
    .filter(path => typeof path === 'string' && artifactPath.test(path)))];
  let availableBytes = 16 * 1024 * 1024;
  return paths.slice(0, 256).map(path => {
    try {
      if (availableBytes <= 0) return { path };
      const bytes = readArtifact(root, path, Math.min(artifactLimit, availableBytes));
      availableBytes -= bytes.length;
      return { path, bytes: bytes.length, sha256: hash(bytes) };
    } catch {
      // Large or replaced outputs remain available by project-relative path.
      return { path };
    }
  });
}

function commandArguments(request, chrome) {
  const { kind, target } = request;
  if (kind === 'verify-film') return [kind, request.path, ...(request.compare ? ['--compare'] : [])];
  if (kind === 'build') return target ? [kind, target] : [kind];
  if (kind === 'package') return [kind, target, '--offline', ...(request.profile ? ['--profile', request.profile] : [])];
  if (kind === 'bundle' || kind === 'deps') return [kind];
  if (['ingest', 'ingest-font', 'ingest-subtitles'].includes(kind)) return [kind, request.path];
  if (kind === 'export-subtitles') return [kind, target];
  if (kind === 'ingest-sequence') return [kind, request.pattern, '--count', String(request.count), '--rate', request.rate,
    ...(request.first === undefined ? [] : ['--first', String(request.first)])];
  if (kind === 'replay') return [kind, target, request.path];
  if (kind === 'render-batch') return [kind, request.path ?? '-', ...(request.renderer ? ['--renderer', request.renderer] : []),
    ...(['webgl', 'webgpu'].includes(request.renderer) && chrome ? ['--chrome', chrome] : [])];
  const args = [kind, target];
  if (kind === 'capture') {
    if (request.path) args.push('--out', request.path);
    if (request.ticks !== undefined) args.push('--ticks', String(request.ticks));
    if (request.input) args.push('--input', request.input);
    if (request.compact) args.push('--compact');
  } else {
    if (request.frame !== undefined) args.push('--frame', String(request.frame));
    if (request.range) args.push('--range', request.range.join(':'));
    if (request.size) args.push('--size', request.size);
    if (request.preset) args.push('--preset', request.preset);
    for (const name of ['spatial', 'temporal', 'shutter']) {
      if (request[name] !== undefined) args.push(`--${name}`, String(request[name]));
    }
    if (request.portrait) args.push('--portrait');
    if (request.shot) args.push('--shot', request.shot);
    if (request.exr) args.push('--exr');
    if (request.passes) args.push('--passes');
    if (request.pngOnly) args.push('--png-only');
    if (request.audioOnly) args.push('--audio-only');
    if (request.stems) args.push('--stems');
    if (request.loudness !== undefined) args.push('--loudness', request.loudness.toFixed(1));
    if (request.renderer) args.push('--renderer', request.renderer);
    if (['webgl', 'webgpu'].includes(request.renderer) && chrome) args.push('--chrome', chrome);
  }
  return args;
}

function signalTree(child, signal) {
  if (!child?.pid) return;
  if (process.platform === 'win32') {
    const processTree = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      stdio: 'ignore', windowsHide: true, env: childEnvironment(),
    });
    processTree.on('error', () => child.kill(signal));
    processTree.unref();
    return;
  }
  try { process.kill(-child.pid, signal); } catch (error) {
    if (error.code !== 'ESRCH') child.kill(signal);
  }
}

export function projectJobs(directory, { chrome, allowGPU = false, timeoutMs = 30 * 60_000 } = {}) {
  const root = realpathSync(directory);
  const jobs = new Map();
  const queue = [];
  const history = jobHistory(root);
  const lease = projectLease(root);
  let active;
  let closed = false;
  let polling;

  const view = ({ id, kind, target, status, createdAt, startedAt, finishedAt, result, files, diagnostic, historyError, retryOf, resumable }) => ({
    id, kind, ...(target ? { target } : {}), status, createdAt,
    ...(startedAt ? { startedAt } : {}), ...(finishedAt ? { finishedAt } : {}),
    ...(result === undefined ? {} : { result, files }), ...(diagnostic ? { diagnostic } : {}),
    ...(historyError ? { historyError } : {}),
    ...(retryOf ? { retryOf } : {}), ...(resumable ? { resumable } : {}),
  });

  function find(id) {
    const job = jobs.get(id) ?? history.entry(id)?.job;
    if (!job) throw new Diagnostic('RG412', 'Job handle is unavailable in this project.');
    return job;
  }

  function finish(job, status, extras = {}) {
    Object.assign(job, extras, { status, finishedAt: new Date().toISOString(), resumable: status !== 'succeeded' });
    try {
      history.put(view(job), job.request);
    } catch (error) {
      job.historyError = { code: 'RG415', message: error.message };
    }
    job.complete();
    const finished = [...jobs.values()].filter(record => terminal.has(record.status));
    while (finished.length > historyLimit) jobs.delete(finished.shift().id);
  }

  function launch() {
    if (closed || active || !queue.length) return;
    let slot;
    try { slot = lease.acquire(); }
    catch (error) {
      finish(queue.shift(), 'failed', { diagnostic: { code: 'RG415', message: error.message, notes: [] } });
      return;
    }
    if (!slot) return;
    const job = queue.shift();
    job.status = 'running';
    job.startedAt = new Date().toISOString();
    active = job;
    const child = spawn(process.execPath, [worker], {
      cwd: root, stdio: [job.input ? 'pipe' : 'ignore', 'pipe', 'pipe', 'ipc'],
      windowsHide: true, detached: process.platform !== 'win32', env: childEnvironment(),
    });
    job.child = child;
    let stdout = Buffer.alloc(0);
    let stderr = Buffer.alloc(0);
    let reason;
    let forceTimeout;
    function stop(message) {
      if (reason) return;
      reason = message;
      signalTree(child, 'SIGTERM');
      forceTimeout = setTimeout(() => signalTree(child, 'SIGKILL'), 2000).unref();
    }
    job.stop = stop;
    const timer = setTimeout(() => stop('Job exceeded its time limit.'), timeoutMs).unref();
    function collect(current, chunk) {
      if (current.length + chunk.length > outputLimit) {
        stop('Job exceeded its output limit.');
        return current;
      }
      return Buffer.concat([current, chunk]);
    }
    child.stdout.on('data', chunk => { stdout = collect(stdout, chunk); });
    child.stderr.on('data', chunk => { stderr = collect(stderr, chunk); });
    child.on('error', error => { reason ??= error.message; });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      clearTimeout(forceTimeout);
      if (job.status === 'cancelling') {
        finish(job, 'cancelled');
      } else if (job.suspending || signal && !reason) {
        finish(job, 'interrupted', { diagnostic: interruption() });
      } else if (!reason && (code === 0 || (code === 1 && job.kind === 'render-batch' && stdout.length))) {
        try {
          const result = JSON.parse(stdout.toString('utf8'));
          const files = snapshotArtifacts(root, result);
          if (code === 0) finish(job, 'succeeded', { result, files });
          else if (result.format === 'riffglass.batch-report/1' && ['partial', 'failed'].includes(result.status)) {
            finish(job, 'failed', { result, files,
              diagnostic: { code: 'RG437', message: 'Some batch variants did not deliver. See the batch report.', notes: [] } });
          } else throw new Diagnostic('RG413', 'Invalid batch result.');
        } catch {
          finish(job, 'failed', { diagnostic: { code: 'RG413', message: 'The toolchain returned an invalid job result.', notes: [] } });
        }
      } else {
        let diagnostic;
        if (!reason) {
          try { diagnostic = JSON.parse(stderr.toString('utf8')); } catch { /* A process exit can lack a diagnostic. */ }
        }
        finish(job, 'failed', { diagnostic: diagnostic ?? { code: 'RG413', message: reason ?? `The toolchain exited with status ${code}.`, notes: [] } });
      }
      active = undefined;
      try { slot.release(); }
      catch (error) { job.historyError ??= { code: 'RG415', message: error.message }; }
      pump();
    });
    try {
      if (!child.pid) return; // A spawn failure is reported by the child events.
      slot.worker(child.pid);
      history.put(view(job), job.request, process.pid, child.pid);
      if (job.input) {
        child.stdin.on('error', () => { /* The child can exit while its input is being sent. */ });
        child.stdin.end(job.input);
        job.input = undefined;
      }
      child.send({ args: commandArguments(job.request, chrome), id: job.id, operation: job.request, root },
        error => { if (error) stop(error.message); });
    } catch (error) { stop(error.message); }
  }

  function pump() {
    if (!closed) {
      for (const job of [...queue]) {
        if (history.cancellation(job.id)) cancelLocal(job);
      }
      if (active?.status === 'running' && history.cancellation(active.id)) cancelLocal(active);
      launch();
    }
    if (closed || (!queue.length && !active)) {
      clearInterval(polling);
      polling = undefined;
    }
  }

  function enqueue(request, retryOf, pin) {
    if (closed || queue.length >= maxQueue) throw new Diagnostic('RG412', 'The job queue is full or closed.');
    const source = request.kind === 'render-batch' ? batchSource(request) : undefined;
    const record = { id: randomUUID(), kind: request.kind, target: request.target, request, retryOf,
      input: Buffer.isBuffer(source) ? source : undefined, status: 'queued', createdAt: new Date().toISOString() };
    record.done = new Promise(resolve => { record.complete = resolve; });
    if (pin) history.putPlan(record.id, pin);
    history.put(view(record), request, process.pid);
    jobs.set(record.id, record);
    queue.push(record);
    polling ??= setInterval(pump, pollMs).unref();
    pump();
    return view(record);
  }

  function checkedRequest(operation) {
    const parsed = jobInput.safeParse(operation);
    if (!parsed.success) throw new Diagnostic('RG412', 'The saved job has invalid operation parameters.');
    validateJob(parsed.data, allowGPU);
    return parsed.data;
  }

  const start = request => enqueue(checkedRequest(request));

  function resume(id) {
    const previous = history.entry(id);
    if (!previous?.operation || !previous.job.resumable || !terminal.has(previous.job.status) || previous.job.status === 'succeeded') {
      throw new Diagnostic('RG412', 'Resume requires an interrupted, failed or cancelled job with a saved operation.');
    }
    return enqueue(checkedRequest(previous.operation), id, history.plan(id));
  }

  function cancelLocal(job) {
    if (job.status === 'queued') {
      queue.splice(queue.indexOf(job), 1);
      finish(job, 'cancelled');
    } else if (job.status === 'running') {
      job.status = 'cancelling';
      try { history.put(view(job), job.request, process.pid, job.child.pid); }
      catch (error) { job.historyError = { code: 'RG415', message: error.message }; }
      job.stop('Job cancelled.');
    }
    return view(job);
  }

  function cancel(id) {
    const job = find(id);
    if (terminal.has(job.status) || job.status === 'cancelling') return view(job);
    history.requestCancel(id);
    return jobs.has(id) ? cancelLocal(job) : view({ ...job, status: 'cancelling' });
  }

  function wait(id, waitMs, signal) {
    const job = find(id);
    if (terminal.has(job.status) || !waitMs || signal.aborted) return Promise.resolve(view(job));
    return new Promise((resolve, reject) => {
      const end = Date.now() + waitMs;
      let timer;
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', poll);
      };
      function poll() {
        try {
          const current = find(id);
          const remaining = end - Date.now();
          if (terminal.has(current.status) || remaining <= 0 || signal.aborted) {
            cleanup();
            resolve(view(current));
          } else timer = setTimeout(poll, Math.min(remaining, pollMs));
        } catch (error) {
          cleanup();
          reject(error);
        }
      }
      signal.addEventListener('abort', poll, { once: true });
      poll();
    });
  }

  function close() {
    if (closed) return active?.done;
    closed = true;
    clearInterval(polling);
    for (const job of queue.splice(0)) {
      if (history.cancellation(job.id)) finish(job, 'cancelled');
      else finish(job, 'interrupted', { diagnostic: interruption() });
    }
    if (active?.status === 'running') {
      if (history.cancellation(active.id)) cancelLocal(active);
      else {
        active.suspending = true;
        active.stop('The session closed.');
      }
    }
    return active?.done;
  }

  function write(action) {
    const slot = !closed && !active && !queue.length && lease.acquire();
    if (!slot) throw new Diagnostic('RG412', 'Wait for the active project work before saving source.');
    try { return action(); } finally { slot.release(); }
  }

  function list(limit) {
    const records = new Map(history.list().map(job => [job.id, job]));
    for (const job of jobs.values()) records.set(job.id, view(job));
    return [...records.values()].sort(compareJobs).slice(0, limit).map(({ files, result, ...summary }) => summary);
  }

  return { start, resume, cancel, wait, list, status: id => view(find(id)), write, close };
}
