import { lstatSync, readdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { Diagnostic } from '../diagnostic.mjs';
import { atomic, fileInside, json, parseJson, readProjectFile } from '../project.mjs';

export const terminal = new Set(['succeeded', 'failed', 'cancelled']);
export const historyLimit = 64;
const storage = 'build/_mcp-jobs';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const date = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const historyBytes = 2 * 1024 * 1024;
const kinds = new Set(['build', 'package', 'bundle', 'deps', 'capture', 'ingest', 'ingest-font', 'ingest-subtitles', 'ingest-sequence',
  'export-subtitles', 'render', 'render-batch', 'replay']);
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
  function get(id) {
    if (!uuid.test(id)) return;
    const path = recordPath(id);
    try {
      if (fileInside(root, path) !== resolve(root, path)) return;
      const record = parseJson(readProjectFile(root, path, historyBytes), path);
      if (record?.format !== 'riffglass.job/1' || record.job?.id !== id || !terminal.has(record.job.status) ||
          !kinds.has(record.job.kind) || !date.test(record.job.createdAt) || !date.test(record.job.finishedAt)) return;
      const { files } = record.job;
      if (files !== undefined && (!Array.isArray(files) || files.length > 256 || files.some(file =>
        typeof file?.path !== 'string' || !artifactPath.test(file.path) ||
        (file.sha256 !== undefined && (typeof file.sha256 !== 'string' || !/^[\da-f]{64}$/.test(file.sha256) ||
          !Number.isSafeInteger(file.bytes) || file.bytes < 0)),
      ))) return;
      return record.job;
    } catch (error) {
      if (!['RG401', 'RG402', 'RG403', 'ENOENT'].includes(error.code)) throw error;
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
    return ids().map(get).filter(Boolean).sort(compareJobs);
  }

  function put(job) {
    const data = json({ format: 'riffglass.job/1', job });
    if (Buffer.byteLength(data) > historyBytes) throw new Diagnostic('RG415', 'The job result exceeds the history size limit.');
    atomic(fileInside(root, recordPath(job.id), { write: true }), data);
    const records = ids();
    if (records.length <= historyLimit) return;
    for (const previous of records.map(get).filter(Boolean).sort(compareJobs).slice(historyLimit)) {
      rmSync(resolve(root, recordPath(previous.id)), { force: true });
    }
  }

  return { get, list, put };
}
