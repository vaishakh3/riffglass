// Optional llama.cpp grammar audit. No model, contexts or request file.
// Compile only grammars rebuilt locally, never grammar text from evidence.
import assert from 'node:assert/strict';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { hash } from '../../../src/project.mjs';
import { partGrammar } from '../field-choice.mjs';
import { asset, targets } from '../field-trials/assets.mjs';
import { grammar } from '../field-trials/protocol.mjs';
import { json } from '../literal/records.mjs';

const stamp = text => ({ bytes: Buffer.byteLength(text), sha256: hash(text) });
const version = '3.22.4';

async function compile(llama, grammar) {
  const parser = await llama.createGrammar({ grammar });
  // Both study grammars are ASCII. Reject NUL and malformed input before
  // crossing the native string boundary. Do not trim or reserialize replies.
  const accepts = text => !/[^\t\r\n\x20-\x7e]/.test(text) && parser._testText(text);
  return { source: grammar, grammar: stamp(grammar), accepts };
}

// The field trial's hand-authored bindings are independent of partGrammar.
function exercise(fields, base, shape) {
  const matched = new Set(), probes = { accepted: 0, excluded: 0 };
  function check(value, allowed) {
    const text = JSON.stringify(value);
    assert.ok(base.accepts(text), 'Unexpected baseline exclusion ' + text);
    assert.equal(shape.accepts(text), allowed, text);
    probes[allowed ? 'accepted' : 'excluded']++;
  }
  check(null, true);
  check([0, 'height', '2cm'], false);
  const names = new Set([...fields.map(f => f.key), 'unknown_part']);
  for (const part of names) {
    for (const name of ['width', 'height', 'depth', 'radius', 'diameter', 'x', 'y', 'z', 'color', 'unknown']) {
      const storage = name === 'diameter' ? 'radius' : name;
      const row = fields.find(f => f.key === part && f.field === storage);
      if (row) matched.add(row.id);
      const length = Boolean(row && storage !== 'color');
      check([part, name, '#dC0A64'], Boolean(row && storage === 'color'));
      check([part, name, '0.2m'], length);
      check([part, name, 'by', '-2 cm'], length);
      if (length) {
        for (const unit of ['m', 'cm', 'mm']) {
          check([part, name, '.25' + unit], true);
          check([part, name, 'by', '+1' + unit], true);
        }
        check([part, name, 'by', '1cm'], false);
        check([part, name, '3'], false);
        check([part, name, 2], false);
      }
    }
  }
  assert.equal(matched.size, fields.length);
  return { fields: matched.size, ...probes };
}

// Audit a sealed report *after* ordinary --verify. The native parser has
// no role in assigning correctness, deciding eligibility or editing files.
export function audit(report, digest, parsers) {
  const { reportSha256, ...body } = report;
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.equal(reportSha256, digest, 'Unexpected report seal');
  assert.equal(hash(json(body)), digest, 'Report content changed');
  const { identity, rows } = body, { protocol, schedule, references } = identity;
  assert.equal(protocol.schema, 'riffglass.fieldChoiceTrials/1');
  assert.equal(protocol.jsonGrammar, grammar);
  assert.equal(body.complete, true);
  assert.ok(Array.isArray(schedule) && schedule.length === 32);
  assert.ok(Array.isArray(rows) && rows.length === schedule.length);
  for (const target of targets) {
    assert.equal(references[target].shapeGrammar, parsers.get(target).shape.source);
  }
  const entries = rows.map(({ index, id, kind, arm, answer, score }, i) => {
    const slot = schedule[i], { target } = slot;
    assert.deepEqual([index, id, kind, arm], [i, slot.id, slot.kind, slot.arm]);
    assert.ok(targets.includes(target) && ['json', 'shape'].includes(arm));
    const parser = parsers.get(target)[arm];
    assert.deepEqual(slot.grammar, parser.grammar);
    assert.equal(typeof answer.text, 'string');
    assert.equal(typeof score.completed, 'boolean');
    const text = stamp(answer.text);
    const accepted = score.completed ? parser.accepts(answer.text) : null;
    return { index, id, target, arm, text, accepted };
  });
  const indices = value => entries.filter(e => e.accepted === value).map(e => e.index);
  const skipped = indices(null);
  return { reportSha256, checked: entries.length - skipped.length, mismatches: indices(false), skipped, entries };
}

export async function withParsers(tools, visit, projects) {
  const dir = join(tools, 'node_modules/node-llama-cpp');
  assert.equal(JSON.parse(readFileSync(join(dir, 'package.json'))).version, version);
  const { getLlama } = await import(pathToFileURL(join(dir, 'dist/index.js')));
  const llama = await getLlama({ gpu: false, build: 'never', skipDownload: true, progressLogs: false, maxThreads: 1 });
  try {
    const base = await compile(llama, grammar);
    const parsers = new Map(), sheets = {};
    for (const target of projects?.keys() ?? targets) {
      const project = projects ? projects.get(target) : await asset(target);
      const shape = await compile(llama, partGrammar(project.sheets.part));
      sheets[target] = { grammar: shape.grammar, ...exercise(project.fields, base, shape) };
      parsers.set(target, { json: base, shape });
    }
    return await visit({ version, json: base.grammar, sheets }, parsers);
  } finally { await llama.dispose(); }
}

if (import.meta.main) {
  const string = { type: 'string' };
  const { values: v } = parseArgs({ options: { tools: string, audit: string, 'report-sha256': string } });
  assert.ok(v.tools && ((v.audit === undefined && v['report-sha256'] === undefined) ||
    (v.audit && v['report-sha256'])), 'Use --tools DIR [--audit FILE --report-sha256 HEX]');
  const result = await withParsers(v.tools, (preflight, parsers) => {
    if (!v.audit) return { preflight };
    const file = lstatSync(v.audit);
    assert.ok(file.isFile() && file.size <= 4 * 1024 * 1024, 'Expected a report up to 4 MiB');
    const report = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(v.audit)));
    return { preflight, audit: audit(report, v['report-sha256'], parsers) };
  });
  process.stdout.write(json(result));
  if (result.audit?.mismatches.length) process.exitCode = 1;
}
