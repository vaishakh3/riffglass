// Run once before sampling, then on each verified report. All grammars
// come from models in the independently pinned collection.
import assert from 'node:assert/strict';
import { lstatSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { hash } from '../../../src/project.mjs';
import { withParsers } from '../field-choice-trials/native.mjs';
import { bytes, json } from '../literal/records.mjs';
import { prepare } from './judge.mjs';

export function audit(book, parsers, report, digest) {
  const { reportSha256, ...body } = report;
  assert.equal(hash(json(body)), digest, 'Changed report');
  assert.equal(reportSha256, digest);
  assert.equal(body.complete, true);
  assert.equal(body.identity.protocol.schema, 'riffglass.spaceTrials/1');
  assert.equal(body.identity.requestsSha256, book.requestsSha256);
  assert.deepEqual(body.identity.schedule, book.schedule);
  assert.deepEqual(body.identity.references, Object.fromEntries(book.references));
  assert.equal(body.rows.length, book.schedule.length);
  const skipped = [], mismatches = [];
  for (const [i, { index, id, arm, kind, score, answer }] of body.rows.entries()) {
    const slot = book.schedule[i], parser = parsers.get(slot.target).shape;
    assert.deepEqual([index, id, kind, arm], [i, slot.id, slot.kind, slot.arm]);
    assert.deepEqual(slot.grammar, parser.grammar);
    assert.equal(book.inputs[i].grammar, parser.source);
    assert.equal(typeof answer.text, 'string');
    assert.equal(typeof score.completed, 'boolean');
    if (!score.completed) skipped.push(i);
    else if (!parser.accepts(answer.text)) mismatches.push(i);
  }
  return { reportSha256, checked: body.rows.length - skipped.length, skipped, mismatches };
}

if (import.meta.main) {
  const string = { type: 'string' };
  const { values: v } = parseArgs({ options: {
    requests: string, sha256: string, tools: string, audit: string, 'report-sha256': string,
  } });
  assert.ok(v.tools && lstatSync(v.requests).size <= 65536);
  const book = await prepare(bytes(v.requests), v.sha256);
  const result = await withParsers(v.tools, (preflight, parsers) => {
    if (!v.audit) {
      assert.equal(v['report-sha256'], undefined);
      return { preflight };
    }
    assert.ok(lstatSync(v.audit).size <= 4194304);
    const report = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes(v.audit)));
    return { preflight, audit: audit(book, parsers, report, v['report-sha256']) };
  }, book.projects);
  process.stdout.write(json(result));
  if (result.audit?.mismatches.length) process.exitCode = 1;
}
