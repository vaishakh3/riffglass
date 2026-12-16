// Private process. It has no inference command and accepts no weights.
// Build and seal the controls before sampling. Grade only sealed journals.
import assert from 'node:assert/strict';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { bytes, json, read, save } from '../literal/records.mjs';
import { layoutGrammar } from '../typed-layout.mjs';
import { complete, sequence, sha } from './feedback.mjs';
import { readCases, validate } from './cases.mjs';
import { gradeAll } from './grade.mjs';
import { common, flag, frozen, outside, sealed, text } from './run.mjs';

export async function prepare(data, digest, protocolSha256) {
  const items = readCases(data, digest);
  const proofs = [];
  for (const item of items) proofs.push(await validate(item));
  const briefs = items.map(r => r.brief);
  const deckSha256 = sha(json(briefs));
  const controls = items.map(({ id, failure }, i) => ({ id, failure: failure ?? null, sha256: sha(json(proofs[i])) }));
  const schedule = sequence(briefs, deckSha256).schedule;
  const plan = { schema: 'riffglass.repairControls/1', protocolSha256, requestsSha256: digest,
    deckSha256, controls, schedule };
  return { plan, briefs, items, proofs };
}

export function audit(accepts, proofs, rows) {
  for (const proof of proofs) assert.ok(accepts(JSON.stringify(proof.layout)), 'Control is outside the grammar');
  assert.ok(accepts('{"decline":true}') && !accepts('{"decline":false}') && !accepts('{}'));
  const mismatches = [], skipped = [];
  for (const [i, row] of rows.entries()) {
    if (!complete(row.answer)) skipped.push(i);
    else if (!accepts(row.answer.text)) mismatches.push(i);
  }
  return { binding: '3.22.4', grammar: sha(layoutGrammar), controls: proofs.length, checked: rows.length - skipped.length,
    skipped, mismatches };
}

async function native(tools, proofs, rows) {
  const dir = join(tools, 'node_modules/node-llama-cpp');
  const pkg = read(join(dir, 'package.json'));
  assert.equal(pkg.name, 'node-llama-cpp');
  assert.equal(pkg.version, '3.22.4');
  const { getLlama } = await import(pathToFileURL(join(dir, 'dist/index.js')));
  const llama = await getLlama({ gpu: false, build: 'never', skipDownload: true, progressLogs: false, maxThreads: 1 });
  try {
    const parser = await llama.createGrammar({ grammar: layoutGrammar });
    return audit(value => !/[^\t\r\n\x20-\x7e]/.test(value) && parser._testText(value), proofs, rows);
  } finally { await llama.dispose(); }
}

async function main() {
  const { values: v } = parseArgs({ options: { ...common, requests: text, sha256: text, plan: flag, deck: text,
    'plan-sha256': text, tools: text, audit: flag, score: flag, repairs: text, 'repairs-sha256': text } });
  assert.equal([v.plan, v.audit, v.score].filter(Boolean).length, 1);
  const protocol = frozen(v);
  assert.ok(lstatSync(v.requests).size <= 65536);
  const { plan, briefs, proofs, items } = await prepare(bytes(v.requests), v.sha256, v['protocol-sha256']);
  if (v.plan) {
    assert.ok(v.deck && !v['plan-sha256'] && !v.tools && !v.drafts && !v.repairs);
    save(outside(v.deck), briefs);
    return plan;
  }
  assert.equal(v['plan-sha256'], sha(json(plan)), 'Control or deck mismatch');
  assert.ok(!v.deck);
  if (v.audit) {
    assert.ok(v.tools && !v.drafts && !v.repairs);
    return native(v.tools, proofs, []);
  }
  const first = sequence(briefs, plan.deckSha256);
  const drafts = await sealed(protocol, first, v.drafts, v['drafts-sha256']);
  const second = sequence(briefs, plan.deckSha256, drafts);
  const repairs = await sealed(protocol, second, v.repairs, v['repairs-sha256'], drafts.identity.model);
  const parser = v.tools ? await native(v.tools, proofs, [...drafts.rows, ...repairs.rows]) : null;
  const result = await gradeAll(items, proofs, drafts, repairs, parser);
  return { schema: 'riffglass.repairReview/1', planSha256: v['plan-sha256'], model: drafts.identity.model,
    draftSha256: drafts.reportSha256, repairSha256: repairs.reportSha256, ...result };
}

if (import.meta.main) process.stdout.write(json(await main()));
