// Private preflight and post-seal scorer. The journal never loads answers
// through this process and this CLI accepts no weights or inference flags.
import assert from 'node:assert/strict';
import { lstatSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { hash } from '../../../src/project.mjs';
import { withParsers } from '../field-choice-trials/native.mjs';
import { manifest } from '../layout-trials/run.mjs';
import { bytes, json, save } from '../literal/records.mjs';
import { flag, outside, sealed, text } from '../repair-trials/run.mjs';
import { prepare as prepareSpace, score } from '../space-trials/judge.mjs';
import { sequence } from './deck.mjs';
import { frozen, pins, profiles } from './run.mjs';
import { outcome, summarize } from './summary.mjs';

export async function prepare(data, digest, protocol) {
  const prior = await prepareSpace(data, digest);
  const models = [];
  for (const { target, source, sheets, files } of prior.projects.values()) {
    const { sheetRevision, ...sheet } = sheets.part;
    models.push({ source, sheet, files });
    const items = prior.cases.filter(c => c.target === target);
    for (let i = 0; i < 3; i++) {
      assert.equal(Boolean(items[i].expected), Boolean(items[5 - i].expected), 'Match reverse-order slots by class');
    }
  }
  const deck = { models, requests: prior.cases.map(({ target, request }) => ({ target, request })) };
  const book = sequence(deck);
  const controls = prior.schedule.flatMap((row, index) => {
    if (row.arm !== 'source') return [];
    const start = Math.floor(index / 2) * 3;
    const position = book.schedule.findIndex((s, i) => i >= start && i < start + 3 && s.arm === 'source');
    assert.deepEqual(book.inputs[position], prior.inputs[index], 'Full-source prompt drift');
    return [{ index, id: row.id, kind: row.kind, control: row.control, target: row.target }];
  });
  assert.equal(controls.length, 12);
  const plan = { schema: 'riffglass.selectionPlan/1', protocolSha256: hash(json(protocol)), requestsSha256: digest,
    deckSha256: book.requestsSha256, scheduleSha256: hash(json(manifest(protocol, book))), controls };
  return { prior, deck, book, plan };
}

export async function grade({ prior, book, plan }, report, parsers) {
  assert.ok(report.complete && report.rows.length === book.schedule.length);
  const rows = [];
  for (const [i, row] of report.rows.entries()) {
    const slot = book.schedule[i], control = plan.controls[Math.floor(i / 3)];
    assert.deepEqual([row.index, row.id, row.kind, row.arm], [i, slot.id, slot.kind, slot.arm]);
    assert.equal(control.target, slot.target);
    const parser = parsers.get(slot.target).shape;
    assert.equal(parser.source, book.inputs[i].grammar);
    const verdict = await score(prior, control.index, row.answer);
    const native = verdict.completed ? parser.accepts(row.answer.text) : null;
    const asset = Array.from(prior.projects.keys()).indexOf(slot.target) + 1;
    rows.push(outcome(i, slot, asset, control.kind, row.answer, verdict, native));
  }
  return { profile: report.identity.model.name, reportSha256: report.reportSha256, summary: summarize(rows), rows };
}

async function main() {
  const { values: v } = parseArgs({ options: { ...pins, requests: text, sha256: text, plan: flag, deck: text,
    'plan-sha256': text, tools: text, audit: flag, 'audit-sha256': text, score: flag,
    small: text, 'small-sha256': text, large: text, 'large-sha256': text } });
  assert.equal([v.plan, v.audit, v.score].filter(Boolean).length, 1);
  const protocol = frozen(v);
  assert.ok(lstatSync(v.requests).size <= 65536);
  const prepared = await prepare(bytes(v.requests), v.sha256, protocol);
  const { plan, book, deck, prior } = prepared;
  if (v.plan) {
    assert.ok(v.deck && !v['plan-sha256'] && !v.tools && !v.small && !v.large);
    save(outside(v.deck), deck);
    return plan;
  }
  assert.ok(v.tools && !v.deck);
  const planSha256 = hash(json(plan));
  assert.equal(planSha256, v['plan-sha256'], 'Private controls changed');
  const reports = [];
  if (v.score) {
    // Reconstruct both complete ungraded journals before scoring either.
    for (const key of ['small', 'large']) {
      const report = await sealed(protocol, book, v[key], v[key + '-sha256']);
      assert.equal(report.identity.model.name, profiles[reports.length], 'Wrong profile');
      reports.push(report);
    }
  } else assert.ok(!v.small && !v.large && !v['audit-sha256']);
  return withParsers(v.tools, async (preflight, parsers) => {
    const audit = { planSha256, preflight };
    if (v.audit) return audit;
    const auditSha256 = hash(json(audit));
    assert.equal(auditSha256, v['audit-sha256'], 'Native preflight changed');
    const results = [];
    for (const report of reports) results.push(await grade(prepared, report, parsers));
    return { schema: 'riffglass.selectionReview/1', planSha256, auditSha256, results };
  }, prior.projects);
}

if (import.meta.main) process.stdout.write(json(await main()));
