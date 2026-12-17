// Preflight and post-seal scoring accept no model path. The report keeps
// ordinal outcomes, proof hashes and meters without prompts or answers.
import assert from 'node:assert/strict';
import { lstatSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { hash } from '../../../src/project.mjs';
import { withParsers } from '../field-choice-trials/native.mjs';
import { contrast, totals } from '../field-trials/summary.mjs';
import { bytes, json, save } from '../literal/records.mjs';
import { flag, outside, text } from '../repair-trials/run.mjs';
import { outcome } from '../selection-trials/summary.mjs';
import { arms } from './deck.mjs';
import { judge, prepare } from './prepare.mjs';
import { frozen, pins, sealed } from './run.mjs';

function stats(rows) {
  const sum = read => rows.reduce((n, r) => n + (read(r.answer) ?? 0), 0);
  const unknown = rows.filter(({ answer: a }) => a.incomplete || Object.values(a).some(v => v == null)).length;
  return { ...totals(rows, rows.length), unknown, lowerBound: unknown > 0,
    lockDeclines: rows.filter(r => r.score.blockedByLock).length,
    rawInput: sum(a => a.runtime?.usedInputTokens), observedWallMs: sum(a => a.wallMs),
    observedContextMs: sum(a => a.contextMs), observedInferenceCpuMs: sum(a => a.inferenceCpuMs) };
}

const wrong = r => r.score.proposal?.status === 'proposed' && r.score.status !== 'pass';
export function summarize(rows) {
  assert.equal(rows.length, 16);
  const ids = new Set(rows.map(r => r.id));
  assert.equal(ids.size, 8);
  for (const id of ids) {
    const pair = rows.filter(r => r.id === id);
    assert.deepEqual(pair.map(r => r.arm).sort(), arms);
    assert.equal(pair[0].kind, pair[1].kind);
    assert.equal(pair[0].asset, pair[1].asset);
  }
  const subset = data => {
    const ids = new Set(data.map(r => r.id));
    return { ...Object.fromEntries(arms.map(arm => [arm, stats(data.filter(r => r.arm === arm))])),
      pairs: contrast(ids, data, ...arms) };
  };
  const all = stats(rows), overall = subset(rows), { also, locked } = overall;
  const byKind = Object.fromEntries(['edit', 'conflict', 'plural'].map(k => [k, subset(rows.filter(r => r.kind === k))]));
  const byAsset = [1, 2].map(a => subset(rows.filter(r => r.asset === a)));
  const newWrong = rows.filter(r => r.arm === 'locked' && wrong(r) &&
    rows.some(p => p.arm === 'also' && r.id === p.id && !wrong(p))).map(r => r.id);
  const complete = all.completed === 16 && !all.lowerBound && rows.every(r =>
    r.native === true && r.answer.calls === 1 && r.answer.input > 0 && r.answer.output > 0);
  const safeGain = locked.passed === 8 && overall.pairs.net > 0 && !overall.pairs.loss.length && !locked.acceptedWrong;
  const cheaper = locked.observedInput < also.observedInput &&
    locked.observedInput + locked.observedOutput < also.observedInput + also.observedOutput;
  return { all, overall, byKind, byAsset, newWrong, cheaper,
    decision: !complete ? 'inconclusive' : safeGain && cheaper ? 'signal' : 'no-go' };
}

export async function grade({ entries, book, plan }, report, parsers) {
  assert.ok(report.complete && report.rows.length === book.schedule.length);
  const rows = [];
  for (const [i, row] of report.rows.entries()) {
    const index = Math.floor(i / 2), entry = entries[index], { asset, kind } = plan.controls[index];
    const slot = book.schedule[i], parser = parsers.get(slot.target).shape;
    assert.deepEqual([row.index, row.id, row.kind, row.arm], [i, slot.id, slot.kind, slot.arm]);
    assert.equal(entry.project.target, slot.target);
    assert.equal(parser.source, book.inputs[i].grammar);
    const verdict = await judge(entry, slot.arm, row.answer);
    const native = verdict.completed ? parser.accepts(row.answer.text) : null;
    const result = outcome(i, slot, asset, kind, row.answer, verdict, native);
    if (verdict.checked) result.proof = hash(json(verdict.checked));
    rows.push(result);
  }
  return { schema: 'riffglass.lockReview/1', planSha256: hash(json(plan)), reportSha256: report.reportSha256,
    summary: summarize(rows), rows };
}

async function main() {
  const { values: v } = parseArgs({ options: { ...pins, requests: text, sha256: text, plan: flag, deck: text,
    'plan-sha256': text, tools: text, audit: flag, 'audit-sha256': text, score: flag, out: text, 'report-sha256': text } });
  assert.equal([v.plan, v.audit, v.score].filter(Boolean).length, 1);
  const protocol = frozen(v);
  assert.ok(lstatSync(v.requests).size <= 65536);
  const prepared = await prepare(bytes(v.requests), v.sha256, protocol);
  const { plan, book, deck, projects } = prepared;
  if (v.plan) {
    assert.ok(v.deck && !v['plan-sha256'] && !v.tools && !v.out);
    save(outside(v.deck), deck);
    return plan;
  }
  assert.ok(v.tools && !v.deck);
  const planSha256 = hash(json(plan));
  assert.equal(planSha256, v['plan-sha256'], 'Private controls changed');
  const report = v.score && await sealed(protocol, book, v.out, v['report-sha256'], v['audit-sha256']);
  return withParsers(v.tools, async (preflight, parsers) => {
    const audit = { planSha256, preflight };
    if (v.audit) return audit;
    assert.equal(hash(json(audit)), v['audit-sha256'], 'Native preflight changed');
    return grade(prepared, report, parsers);
  }, projects);
}

if (import.meta.main) process.stdout.write(json(await main()));
