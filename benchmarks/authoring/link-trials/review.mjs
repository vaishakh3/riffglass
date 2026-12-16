// Private planning, native grammar validation and scoring. No GGUF inputs.
import assert from 'node:assert/strict';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { parse } from '../layout-trials/cases.mjs';
import { bytes, json, read, save } from '../literal/records.mjs';
import { validate } from '../repair-trials/cases.mjs';
import { complete, sha } from '../repair-trials/feedback.mjs';
import { flag, outside, sealed, text } from '../repair-trials/run.mjs';
import { deck, inventoryOf, parseReply, reply, sequence, table } from './format.mjs';
import { gradeAll, redacted, resolve } from './grade.mjs';
import { common, frozen } from './run.mjs';

const fields = (value, names) => assert.deepEqual(Object.keys(value).sort(), names.split(' ').sort());

export function readCases(data, digest) {
  assert.ok(data.length <= 65536 && sha(data) === digest, 'Check the sealed request file');
  const records = parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  // Explicit projection of the author's public inputs. Never derive any
  // inventory, prompt or sampling order from an expected answer.
  const entries = deck(records.map(({ instruction, inventory }) => ({ instruction, inventory })));
  const ids = new Set(), failures = [], axes = [], roots = new Set(), rowOrders = new Set();
  let oddRefusals = 0, rowRepaint = false;
  const items = records.map((record, i) => {
    const { id, expected, failure, reason } = record;
    assert.ok(typeof id === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(id) && !ids.has(id));
    ids.add(id);
    assert.ok(!entries[i].instruction.match(/[a-zA-Z0-9_-]+/g)?.includes(id), 'Keep the case ID private');
    const refusal = expected === null;
    fields(record, 'id instruction inventory expected' + (refusal ? ' reason failure witness' : ''));
    const key = refusal ? record.witness : expected;
    fields(key, refusal ? 'height groups' : 'height groups repaint');
    assert.ok(Array.isArray(key.groups) && key.groups.every(Array.isArray));
    if (refusal) {
      assert.ok(typeof reason === 'string' && reason.trim() && reason.isWellFormed() &&
        !reason.includes('\0') && Buffer.byteLength(reason) <= 512);
      failures.push(failure);
      if (i % 2 === 0) oddRefusals++;
    }
    // Use the same order for replay regardless of private key ordering.
    const groups = key.groups.toSorted(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    if (!refusal) {
      const root = groups.findIndex(g => g.length === 4);
      assert.ok(root >= 0);
      roots.add(root === 0 ? 'first' : root === groups.length - 1 ? 'last' : 'middle');
      for (const line of groups) if (line.length === 8) {
        rowOrders.add(i % 2);
        if (key.repaint === line[0]) rowRepaint = true;
        axes.push(line[7]);
      }
    }
    const { instruction, inventory } = entries[i];
    return { ...record, inventory, [refusal ? 'witness' : 'expected']: { ...key, groups },
      brief: instruction + '\n' + table(inventory) };
  });
  assert.deepEqual(failures.sort(), ['cycle', 'support']);
  assert.equal(oddRefusals, 1, 'One refusal per pair order');
  assert.deepEqual(axes.sort(), ['x', 'y', 'z']);
  assert.equal(roots.size, 3, 'Vary root position in sorted inventories');
  assert.equal(rowOrders.size, 2, 'Use rows in both pair orders');
  assert.ok(rowRepaint, 'Include an edit to a complete row');
  return { items, entries };
}

export async function prepare(data, digest, protocolSha256) {
  const { items, entries } = readCases(data, digest);
  const deckSha256 = sha(json(entries)), book = sequence(entries, deckSha256);
  const proofs = [];
  for (const item of items) {
    const proof = await validate(item);
    assert.deepEqual(inventoryOf(proof.layout), item.inventory, 'Reviewed inventory and private key differ');
    let baseline;
    for (const arm of ['json', 'links']) {
      const parsed = parseReply(arm, item.inventory, reply(arm, proof.layout));
      assert.deepEqual(parsed.layout, proof.layout);
      const result = resolve(arm, item.inventory, parsed);
      assert.deepEqual(result.report, proof.report);
      assert.equal(Boolean(result.plan), Boolean(item.expected));
      if (baseline) assert.deepEqual(result, baseline);
      else baseline = result;
    }
    proofs.push(proof);
  }
  const controls = items.map(({ id, failure }, i) => ({ id, failure: failure ?? null, sha256: sha(json(proofs[i])) }));
  const plan = { schema: 'riffglass.linkControls/1', protocolSha256, requestsSha256: digest,
    deckSha256, controls, schedule: book.schedule };
  return { plan, book, items, entries, proofs };
}

// Compile each exact slot grammar once. Check both private controls and
// completed journal bytes with the pinned native parser, without weights.
export async function audit(tools, book, proofs, journals = {}) {
  const dir = join(tools, 'node_modules/node-llama-cpp');
  const pkg = read(join(dir, 'package.json'));
  assert.equal(pkg.name, 'node-llama-cpp');
  assert.equal(pkg.version, '3.22.4');
  const { getLlama } = await import(pathToFileURL(join(dir, 'dist/index.js')));
  const llama = await getLlama({ gpu: false, build: 'never', skipDownload: true, progressLogs: false, maxThreads: 1 });
  const results = Object.fromEntries(Object.keys(journals).map(k => [k, { checked: 0, skipped: [], mismatches: [] }]));
  try {
    for (const [i, input] of book.inputs.entries()) {
      const parser = await llama.createGrammar({ grammar: input.grammar });
      const accepts = s => s.length <= 4096 && !/[^\n\x20-\x7e]/.test(s) && parser._testText(s);
      const { arm } = book.schedule[i], { layout } = proofs[Math.floor(i / 2)];
      const control = reply(arm, layout);
      assert.ok(accepts(control) && accepts('decline'), 'Control outside grammar');
      assert.ok(!accepts(control + ' ') && !accepts('submit\n') && !accepts('decline\n'));
      assert.ok(!accepts(reply(arm === 'json' ? 'links' : 'json', layout)), 'Wrong format accepted');
      for (const [name, journal] of Object.entries(journals)) {
        const { answer } = journal.rows[i], result = results[name];
        if (!complete(answer)) result.skipped.push(i);
        else {
          result.checked++;
          if (!accepts(answer.text)) result.mismatches.push(i);
        }
      }
    }
  } finally { await llama.dispose(); }
  return { binding: pkg.version, grammars: book.inputs.length, results };
}

async function main() {
  const { values: v } = parseArgs({ options: { ...common, requests: text, sha256: text, plan: flag, deck: text,
    'plan-sha256': text, tools: text, audit: flag, score: flag, redacted: flag,
    small: text, 'small-sha256': text, large: text, 'large-sha256': text } });
  assert.equal([v.plan, v.audit, v.score].filter(Boolean).length, 1);
  assert.ok(!v.redacted || v.score, '--redacted is for sealed review only');
  const protocol = frozen(v);
  assert.ok(lstatSync(v.requests).size <= 65536);
  const { plan, book, items, entries, proofs } = await prepare(bytes(v.requests), v.sha256, v['protocol-sha256']);
  if (!v.score) assert.ok(!v.small && !v.large && !v['small-sha256'] && !v['large-sha256']);
  if (v.plan) {
    assert.ok(v.deck && !v['plan-sha256'] && !v.tools);
    save(outside(v.deck), entries);
    return plan;
  }
  const planSha256 = sha(json(plan));
  assert.equal(planSha256, v['plan-sha256'], 'Control plan changed');
  assert.ok(!v.deck);
  if (v.audit) return { planSha256, ...await audit(v.tools, book, proofs) };

  const journals = {};
  for (const [i, name] of ['small', 'large'].entries()) {
    journals[name] = await sealed(protocol, book, v[name], v[name + '-sha256']);
    assert.equal(journals[name].identity.model.name, protocol.profiles[i], 'Unexpected profile');
  }
  // No private scoring until both complete journals and external seals match.
  const native = v.tools ? await audit(v.tools, book, proofs, journals) : null;
  const profiles = {};
  for (const [name, journal] of Object.entries(journals)) {
    const result = await gradeAll(items, proofs, journal, native?.results[name] ?? null);
    profiles[name] = { model: journal.identity.model, reportSha256: journal.reportSha256,
      ...(v.redacted ? redacted(result, journal) : result) };
  }
  return { schema: v.redacted ? 'riffglass.linkSummary/1' : 'riffglass.linkReview/1', planSha256,
    protocolSha256: plan.protocolSha256, deckSha256: plan.deckSha256, nativeBinding: native?.binding ?? null, profiles };
}

if (import.meta.main) process.stdout.write(json(await main()));
