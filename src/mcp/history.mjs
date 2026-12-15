import { lstatSync, readdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { Diagnostic } from '../diagnostic.mjs';
import { atomic, fileInside, json, parseJson, readProjectFile } from '../project.mjs';
import { liveProcess, processStart, startToken } from './lease.mjs';

export const terminal = new Set(['succeeded', 'failed', 'cancelled', 'interrupted']);
const pending = new Set(['queued', 'running', 'cancelling']);
export const historyLimit = 64;
const storage = 'build/_mcp-jobs';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const digest = /^[\da-f]{64}$/;
const date = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const historyBytes = 2 * 1024 * 1024;
const kinds = new Set(['build', 'package', 'bundle', 'deps', 'capture', 'ingest', 'ingest-font', 'ingest-subtitles', 'ingest-sequence',
  'export-subtitles', 'render', 'render-batch', 'replay', 'verify-film']);
export const artifactPath = /^(?:build|takes|media\/objects|fonts\/objects|subtitles\/objects)\/(?!_mcp-jobs(?:\/|$))[\w./-]+$/;

export function readArtifact(root, path, max) {
  if (typeof path !== 'string' || !artifactPath.test(path) || fileInside(root, path) !== resolve(root, path)) {
    throw new Diagnostic('RG412', 'This job artifact is unavailable.');
  }
  return readProjectFile(root, path, max);
}

export function compareJobs(a, b) {
  return b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id);
}

export function jobHistory(root) {
  const recordPath = id => `${storage}/${id}.json`;
  function read(path, max) {
    try {
      if (fileInside(root, path) !== resolve(root, path)) return;
      return readProjectFile(root, path, max);
    } catch (error) {
      if (!['RG401', 'RG402', 'ENOENT'].includes(error.code)) throw error;
    }
  }
  const marker = (id, type) => `${storage}/${id}.${type}`;
  const cancellation = id => uuid.test(id) && Boolean(read(marker(id, 'cancel'), 64));
  const ownerPid = pid => Number.isInteger(pid) && pid > 0 && pid <= 0x7fffffff;

  function entry(id) {
    if (!uuid.test(id)) return;
    const path = recordPath(id);
    try {
      const bytes = read(path, historyBytes);
      if (!bytes) return;
      const record = parseJson(bytes, path);
      const { job, format, operation, owner, worker, ownerStart, workerStart } = record ?? {};
      if ([ownerStart, workerStart].some(start => start !== undefined && (typeof start !== 'string' || !startToken.test(start)))) return;
      if (!['riffglass.job/1', 'riffglass.job/2'].includes(format) || job?.id !== id ||
          !kinds.has(job.kind) || !date.test(job.createdAt)) return;
      if (terminal.has(job.status)) {
        if (!date.test(job.finishedAt)) return;
      } else if (format !== 'riffglass.job/2' || !pending.has(job.status) || !ownerPid(owner) ||
          (worker !== undefined && !ownerPid(worker))) return;
      if (format === 'riffglass.job/2' && (!operation || operation.kind !== job.kind || operation.target !== job.target)) return;
      const { files } = job;
      if (files !== undefined && (!Array.isArray(files) || files.length > 256 || files.some(file =>
        typeof file?.path !== 'string' || !artifactPath.test(file.path) ||
        (file.sha256 !== undefined && (typeof file.sha256 !== 'string' || !digest.test(file.sha256) ||
          !Number.isSafeInteger(file.bytes) || file.bytes < 0)),
      ))) return;
      if (pending.has(job.status)) {
        const cancelled = job.status === 'cancelling' || cancellation(id);
        if (!liveProcess(owner, ownerStart) && !liveProcess(worker, workerStart)) {
          // Reading an abandoned record does not change files or restart work.
          record.job = { ...job, status: cancelled ? 'cancelled' : 'interrupted',
            diagnostic: cancelled ? undefined : interruption(), resumable: true };
        } else if (cancelled) record.job = { ...job, status: 'cancelling' };
      }
      return record;
    } catch (error) {
      if (error.code !== 'RG403') throw error;
    }
  }

  function ids() {
    const folder = resolve(root, storage);
    try {
      if (!lstatSync(folder).isDirectory() || fileInside(root, storage) !== folder) {
        throw new Diagnostic('RG415', 'Job history needs a real directory inside the project.');
      }
      return readdirSync(folder, { withFileTypes: true })
        .filter(entry => entry.isFile() && entry.name.endsWith('.json'))
        .map(entry => entry.name.slice(0, -5)).filter(id => uuid.test(id));
    } catch (error) {
      if (!['ENOENT', 'RG402'].includes(error.code)) throw error;
      return [];
    }
  }

  function list() {
    return ids().map(id => entry(id)?.job).filter(Boolean).sort(compareJobs);
  }

  function put(job, operation, owner, worker) {
    const data = json({ format: 'riffglass.job/2', job, operation, owner, worker,
      ownerStart: processStart(owner), workerStart: processStart(worker) });
    if (Buffer.byteLength(data) > historyBytes) throw new Diagnostic('RG415', 'The job result exceeds the history size limit.');
    atomic(fileInside(root, recordPath(job.id), { write: true }), data, 0o600);
    if (!terminal.has(job.status)) return;
    rmSync(resolve(root, marker(job.id, 'cancel')), { force: true });
    const records = ids();
    if (records.length <= historyLimit) return;
    for (const previous of list().filter(job => terminal.has(job.status)).slice(historyLimit)) {
      rmSync(resolve(root, recordPath(previous.id)), { force: true });
      for (const type of ['plan', 'cancel']) rmSync(resolve(root, marker(previous.id, type)), { force: true });
    }
  }

  function plan(id) {
    if (!uuid.test(id)) return;
    const value = read(marker(id, 'plan'), 64)?.toString();
    if (value && digest.test(value)) return value;
  }

  function putPlan(id, value) {
    if (!uuid.test(id) || !digest.test(value)) throw new Diagnostic('RG415', 'Invalid job plan record.');
    atomic(fileInside(root, marker(id, 'plan'), { write: true }), value, 0o600);
  }

  function requestCancel(id) {
    if (!uuid.test(id)) throw new Diagnostic('RG412', 'Invalid job handle.');
    atomic(fileInside(root, marker(id, 'cancel'), { write: true }), 'cancelled', 0o600);
  }

  return { entry, list, put, plan, putPlan, requestCancel, cancellation };
}

export const interruption = () => ({ code: 'RG416', message: 'The job stopped before completing. Resume to verify and reuse its checkpoints.', notes: [] });
