// No private key, ground truth, verdict or previous study output is accepted
// by this driver. Each phase uses a new journal, fresh independent contexts
// and the original immutable single-call reservations.
import assert from 'node:assert/strict';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { checkModel } from '../call-trials/run.mjs';
import { bytes, json, read } from '../literal/records.mjs';
import { manifest, run, verify } from '../layout-trials/run.mjs';
import { parse } from '../layout-trials/cases.mjs';
import { bindingFor, inference } from '../run-study.mjs';
import { freeze as original } from '../typed-layout-trials/run.mjs';
import { checklist, deck, directions, sequence, sha } from './feedback.mjs';

export const text = { type: 'string' }, flag = { type: 'boolean' };
export const common = { revision: text, 'protocol-sha256': text, drafts: text, 'drafts-sha256': text };

export function freeze(revision) {
  const { schema, card, grammars, ...originalProtocol } = original(revision);
  const files = ['PROTOCOL.md', 'AUTHORS.md', 'feedback.mjs', 'run.mjs', 'cases.mjs', 'grade.mjs', 'review.mjs']
    .map(file => 'benchmarks/authoring/repair-trials/' + file)
    .concat(['test/repair-trials.test.mjs']);
  for (const file of files) originalProtocol.components[file] = sha(bytes(new URL('../../../' + file, import.meta.url)));
  return { ...originalProtocol, schema: 'riffglass.repairTrials/1', grammar: grammars.fields, directions, checklist,
    profiles: ['Qwen2.5-Coder-1.5B-Instruct', 'Qwen2.5-Coder-7B-Instruct'], firstTurns: 12, pairedTurns: 24 };
}

export function frozen(v) {
  const protocol = freeze(v.revision);
  assert.equal(sha(json(protocol)), v['protocol-sha256'], 'Protocol mismatch');
  return protocol;
}

export function readDeck(path, digest) {
  const data = bytes(path);
  assert.ok(data.length <= 65536);
  assert.equal(sha(data), digest, 'Changed public deck');
  const briefs = deck(parse(new TextDecoder('utf-8', { fatal: true }).decode(data)));
  assert.equal(json(briefs), data.toString(), 'Use the canonical deck from private preflight');
  return briefs;
}

export function outside(path) {
  const out = resolve(path), repo = realpathSync(resolve(import.meta.dirname, '../../..'));
  const folder = realpathSync(existsSync(out) ? out : dirname(out));
  assert.ok(folder !== repo && !folder.startsWith(repo + sep), 'Use a private directory outside this checkout');
  return out;
}

export async function sealed(protocol, book, directory, digest, expectedModel) {
  assert.match(digest, /^[0-9a-f]{64}$/, 'Supply the externally recorded report digest');
  const out = outside(directory), { model } = read(join(out, 'manifest.json'));
  checkModel(model);
  if (expectedModel) assert.deepEqual(model, expectedModel, 'Both phases require the same profile');
  const report = await verify(out, book, { ...manifest(protocol, book), model });
  assert.equal(report.reportSha256, digest, 'Report does not match its external seal');
  return report;
}

async function main() {
  const { values: v } = parseArgs({ options: { ...common, freeze: flag, phase: text, deck: text,
    'deck-sha256': text, out: text, tools: text, weights: text, resume: flag, verify: flag, 'report-sha256': text } });
  if (v.freeze) {
    assert.equal(Object.keys(v).length, 2);
    return freeze(v.revision);
  }
  const start = performance.now();
  const protocol = frozen(v), digest = v['deck-sha256'];
  const briefs = readDeck(v.deck, digest);
  const first = sequence(briefs, digest);
  assert.ok(v.phase === 'draft' || v.phase === 'repair');
  if (v.phase === 'draft') assert.ok(!v.drafts && !v['drafts-sha256']);
  const parent = v.phase === 'repair' ? await sealed(protocol, first, v.drafts, v['drafts-sha256']) : null;
  const book = parent ? sequence(briefs, digest, parent) : first;
  const out = outside(v.out);
  let report;
  if (v.verify) {
    assert.ok(!v.tools && !v.weights && !v.resume);
    report = await sealed(protocol, book, out, v['report-sha256'], parent?.identity.model);
  } else {
    assert.ok(!v['report-sha256']);
    const binding = await bindingFor(v);
    checkModel(binding.model);
    if (parent) assert.deepEqual(binding.model, parent.identity.model, 'Profile mismatch');
    const identity = { ...manifest(protocol, book), model: binding.model };
    report = await run(out, book, identity, () => inference(binding, v.weights),
      { start, resume: v.resume, privatePaths: [v.tools, v.weights] });
  }
  return { model: report.identity.model.name, phase: v.phase, summary: report.summary, reportSha256: report.reportSha256 };
}

if (import.meta.main) process.stdout.write(json(await main()));
