// No private grading material or inference-time feedback. The public
// journal stores immutable reservations and the actual decoder meters.
import assert from 'node:assert/strict';
import { lstatSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { hash } from '../../../src/project.mjs';
import { manifest, run, verify } from '../layout-trials/run.mjs';
import { bytes, elapsed, json } from '../literal/records.mjs';
import { flag, outside, text } from '../repair-trials/run.mjs';
import { bindingFor, generate } from '../run-study.mjs';
import { read } from '../space-trials/cases.mjs';
import { freeze as space } from '../space-trials/run.mjs';
import { arms, directions, first, order, sequence } from './deck.mjs';

export const pins = { revision: text, 'protocol-sha256': text };
const profile = { name: 'Qwen2.5-Coder-1.5B-Instruct', quantization: 'Q4_K_M',
  sha256: 'cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046',
  engine: 'node-llama-cpp', binding: '3.22.4', threads: 1, gpuLayers: 0, freshContext: true,
  parallelRequests: 1, billedCost: null, cachedTokens: null };

export function freeze(revision) {
  const protocol = space(revision);
  const files = ['test/lock-trials.test.mjs', 'benchmarks/authoring/repair-trials/run.mjs',
    'benchmarks/authoring/selection-trials/deck.mjs', 'benchmarks/authoring/selection-trials/summary.mjs',
    ...['PROTOCOL.md', 'deck.mjs', 'prepare.mjs', 'run.mjs', 'review.mjs'].map(f => 'benchmarks/authoring/lock-trials/' + f)];
  for (const path of files) protocol.components[path] = hash(bytes(new URL('../../../' + path, import.meta.url)));
  return { ...protocol, schema: 'riffglass.lockTrials/1', directions, arms, turnsPerProfile: 16, order, first, profile };
}

export function frozen(v) {
  const protocol = freeze(v.revision);
  assert.equal(hash(json(protocol)), v['protocol-sha256'], 'Protocol mismatch');
  return protocol;
}

export function publicBook(protocol, data, deckSha, scheduleSha) {
  const deck = read(data, deckSha, 65536);
  assert.equal(data.toString(), json(deck), 'Use the original deck');
  const book = sequence(deck);
  assert.equal(hash(json(manifest(protocol, book))), scheduleSha, 'Changed public schedule');
  return book;
}

function identity(protocol, book, auditSha256) {
  assert.match(auditSha256, /^[a-f0-9]{64}$/, 'Record the native grammar audit first');
  return { ...manifest(protocol, book), auditSha256, model: profile };
}

export async function sealed(protocol, book, directory, digest, audit) {
  assert.match(digest, /^[a-f0-9]{64}$/, 'Supply the externally recorded report digest');
  const report = await verify(outside(directory), book, identity(protocol, book, audit));
  assert.equal(report.reportSha256, digest, 'Changed journal seal');
  return report;
}

// Keep the previous seed, sampler, chat wrapper, limits and token accounting.
// Limit both the global scheduler and the per-call context to one CPU thread.
export function single(model) {
  return { tokenizer: model.tokenizer, tokenize: text => model.tokenize(text),
    createContext: options => model.createContext({ ...options, threads: 1 }) };
}

async function inference(binding, weights) {
  const start = performance.now();
  const { getLlama, LlamaChatSession } = await import(pathToFileURL(binding.enginePath));
  const llama = await getLlama({ gpu: false, build: 'never', skipDownload: true, progressLogs: false, maxThreads: 1 });
  try {
    const model = await llama.loadModel({ modelPath: resolve(weights), gpuLayers: 0 });
    const grammars = new Map();
    return {
      info: { buildType: llama.buildType, runtime: llama.llamaCppRelease, loadMs: elapsed(start) },
      async answer({ system, grammar, prompt, seed }, record) {
        if (!grammars.has(grammar)) grammars.set(grammar, await llama.createGrammar({ grammar }));
        return generate(single(model), LlamaChatSession, prompt, system, seed, grammars.get(grammar), record);
      },
      async close() {
        try { await model.dispose(); } finally { await llama.dispose(); }
      },
    };
  } catch (error) {
    await llama.dispose();
    throw error;
  }
}

async function main() {
  const { values: v } = parseArgs({ options: { ...pins, freeze: flag, deck: text, 'deck-sha256': text,
    'schedule-sha256': text, 'audit-sha256': text, out: text, tools: text, weights: text,
    resume: flag, verify: flag, 'report-sha256': text } });
  if (v.freeze) {
    assert.equal(Object.keys(v).length, 2);
    return freeze(v.revision);
  }
  const start = performance.now(), protocol = frozen(v);
  assert.ok(lstatSync(v.deck).size <= 65536);
  const book = publicBook(protocol, bytes(v.deck), v['deck-sha256'], v['schedule-sha256']);
  const out = outside(v.out);
  let report;
  if (v.verify) {
    assert.ok(!v.tools && !v.weights && !v.resume);
    report = await sealed(protocol, book, out, v['report-sha256'], v['audit-sha256']);
  } else {
    assert.ok(!v['report-sha256']);
    assert.equal(availableParallelism(), 1, 'Run under single CPU affinity');
    const id = identity(protocol, book, v['audit-sha256']);
    const binding = await bindingFor(v);
    assert.deepEqual({ ...binding.model, threads: 1 }, profile);
    report = await run(out, book, id, () => inference(binding, v.weights),
      { start, resume: v.resume, privatePaths: [v.tools, v.weights] });
  }
  return { model: report.identity.model.name, summary: report.summary, reportSha256: report.reportSha256 };
}

if (import.meta.main) process.stdout.write(json(await main()));
