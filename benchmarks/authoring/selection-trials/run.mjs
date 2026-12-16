// This process has no private requests, oracle, labels or accuracy metric.
import assert from 'node:assert/strict';
import { lstatSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { hash } from '../../../src/project.mjs';
import { checkModel } from '../call-trials/run.mjs';
import { manifest, run } from '../layout-trials/run.mjs';
import { bytes, json } from '../literal/records.mjs';
import { flag, outside, sealed, text } from '../repair-trials/run.mjs';
import { bindingFor, inference } from '../run-study.mjs';
import { read } from '../space-trials/cases.mjs';
import { freeze as spaceFreeze } from '../space-trials/run.mjs';
import { arms, checks, orders, sequence } from './deck.mjs';

export const pins = { revision: text, 'protocol-sha256': text };
export const profiles = ['Qwen2.5-Coder-1.5B-Instruct', 'Qwen2.5-Coder-7B-Instruct'];

export function freeze(revision) {
  const protocol = spaceFreeze(revision);
  const files = ['test/selection-trials.test.mjs', 'benchmarks/authoring/repair-trials/run.mjs',
    ...['PROTOCOL.md', 'deck.mjs', 'run.mjs', 'review.mjs', 'summary.mjs'].map(f => 'benchmarks/authoring/selection-trials/' + f)];
  for (const path of files) protocol.components[path] = hash(bytes(new URL('../../../' + path, import.meta.url)));
  return { ...protocol, schema: 'riffglass.selectionTrials/1', turnsPerProfile: 36, arms, orders, checks, profiles };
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

async function main() {
  const { values: v } = parseArgs({ options: { ...pins, freeze: flag, deck: text, 'deck-sha256': text,
    'schedule-sha256': text, out: text, tools: text, weights: text, resume: flag, verify: flag, 'report-sha256': text } });
  if (v.freeze) {
    assert.equal(Object.keys(v).length, 2);
    return freeze(v.revision);
  }
  const start = performance.now();
  const protocol = frozen(v);
  assert.ok(lstatSync(v.deck).size <= 65536);
  const book = publicBook(protocol, bytes(v.deck), v['deck-sha256'], v['schedule-sha256']);
  const out = outside(v.out);
  let report;
  if (v.verify) {
    assert.ok(!v.tools && !v.weights && !v.resume);
    report = await sealed(protocol, book, out, v['report-sha256']);
  } else {
    assert.ok(!v['report-sha256']);
    const binding = await bindingFor(v);
    checkModel(binding.model);
    const identity = { ...manifest(protocol, book), model: binding.model };
    report = await run(out, book, identity, () => inference(binding, v.weights),
      { start, resume: v.resume, privatePaths: [v.tools, v.weights] });
  }
  return { model: report.identity.model.name, summary: report.summary, reportSha256: report.reportSha256 };
}

if (import.meta.main) process.stdout.write(json(await main()));
