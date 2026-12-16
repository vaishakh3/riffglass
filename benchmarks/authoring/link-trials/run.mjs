// The sampler accepts the public deck only. No key, grading callback,
// reference assembly or model-specific correction enters generation.
import assert from 'node:assert/strict';
import { lstatSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { checkModel } from '../call-trials/run.mjs';
import { parse } from '../layout-trials/cases.mjs';
import { manifest, run } from '../layout-trials/run.mjs';
import { bytes, json } from '../literal/records.mjs';
import { sha } from '../repair-trials/feedback.mjs';
import { flag, freeze as original, outside, sealed, text } from '../repair-trials/run.mjs';
import { bindingFor, inference } from '../run-study.mjs';
import { deck, rules, sequence, system } from './format.mjs';

export const common = { revision: text, 'protocol-sha256': text };

export function freeze(revision) {
  const { schema, grammar, directions, checklist, firstTurns, pairedTurns, ...parent } = original(revision);
  const files = ['AUTHORS.md', 'PROTOCOL.md', 'format.mjs', 'run.mjs', 'grade.mjs', 'review.mjs']
    .map(name => 'benchmarks/authoring/link-trials/' + name).concat('test/link-trials.test.mjs');
  for (const file of files) parent.components[file] = sha(bytes(new URL('../../../' + file, import.meta.url)));
  return { ...parent, schema: 'riffglass.linkTrials/1', system, rules, cases: 8, turnsPerProfile: 16 };
}

export function frozen(v) {
  const protocol = freeze(v.revision);
  assert.equal(sha(json(protocol)), v['protocol-sha256'], 'Frozen source or protocol mismatch');
  return protocol;
}

export function readDeck(path, digest) {
  assert.ok(lstatSync(path).size <= 65536);
  const data = bytes(path);
  assert.equal(sha(data), digest, 'Public deck changed');
  const entries = deck(parse(new TextDecoder('utf-8', { fatal: true }).decode(data)));
  assert.equal(json(entries), data.toString(), 'Use the canonical public deck from preflight');
  return entries;
}

async function main() {
  const { values: v } = parseArgs({ options: { ...common, freeze: flag, deck: text, 'deck-sha256': text,
    out: text, verify: flag, 'report-sha256': text, tools: text, weights: text, resume: flag } });
  if (v.freeze) {
    assert.equal(Object.keys(v).length, 2, 'Use --freeze --revision SHA before collecting any requests');
    return freeze(v.revision);
  }
  const start = performance.now(), protocol = frozen(v);
  const digest = v['deck-sha256'], book = sequence(readDeck(v.deck, digest), digest);
  const out = outside(v.out);
  let report;
  if (v.verify) {
    assert.ok(!v.resume && !v.tools && !v.weights);
    report = await sealed(protocol, book, out, v['report-sha256']);
  } else {
    assert.ok(v.tools && v.weights && !v['report-sha256']);
    const binding = await bindingFor(v);
    checkModel(binding.model);
    const identity = { ...manifest(protocol, book), model: binding.model };
    report = await run(out, book, identity, () => inference(binding, v.weights),
      { start, resume: v.resume, privatePaths: [v.tools, v.weights] });
  }
  return { model: report.identity.model.name, reportSha256: report.reportSha256, summary: report.summary };
}

if (import.meta.main) process.stdout.write(json(await main()));
