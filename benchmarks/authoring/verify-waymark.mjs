// Offline audit of the first Waymark study. All held files stay local.
// This command accepts directories, reads only fixed filenames, and emits
// aggregate measurements. Never pass a resolver or write a proposal.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { compareWaymark, inspectWaymark, readWaymark } from './waymark.mjs';

const usage = 'Usage: node benchmarks/authoring/verify-waymark.mjs --held DIR --reports DIR [--project DIR]';
const revision = '2a6182351e9323838bff4033812bc531cc70ed98';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => JSON.stringify(value, null, 2) + '\n';
const original = fileURLToPath(new URL('../../docs/examples/waymark/', import.meta.url));
const registered = new URL('../../docs/benchmarks/authoring/directions/waymark/inputs.sha256', import.meta.url);

function read(dir, name, sha) {
  const path = join(dir, name), info = lstatSync(path);
  assert.ok(info.isFile() && info.size <= 1024 * 1024);
  const bytes = readFileSync(path);
  assert.equal(hash(bytes), sha);
  return bytes;
}

let problem = usage;
function verify() {
  const dir = { type: 'string' };
  const { values, tokens } = parseArgs({
    tokens: true,
    options: { held: dir, reports: dir, project: dir, help: { type: 'boolean' } },
  });
  assert.equal(tokens.length, Object.keys(values).length);
  const { held, reports, project = original, help } = values;
  if (help) return console.log(usage);
  assert.ok(held && reports && project);

  problem = 'The frozen report is missing or changed.';
  const raw = read(reports, 'initial.json', 'f6b2fa741219a450d4a5b82b34451baa0cd9cefb30a3a22a4b900f4b7bc5b81f');
  const { reportSha256, ...saved } = JSON.parse(raw);
  assert.equal(hash(json(saved)), reportSha256);
  assert.equal(saved.format, 'riffglass.waymarkDirections/1');
  assert.equal(saved.revision, revision);
  problem = 'The original attempts journal is missing or changed.';
  const trace = read(reports, 'initial.json.attempts.jsonl', saved.journalSha256);

  problem = 'The held inputs or their public digest list are missing or changed.';
  const manifest = readFileSync(registered);
  assert.equal(hash(manifest), 'a7f2f8c5273520e89969a6f6da20c13e53e9a1adcf8a5d5dbd02e91206e3895c');
  const pins = new Map(manifest.toString().trimEnd().split('\n').map(line => line.split('  ').reverse()));
  for (const name of ['contract.txt', 'METHOD.md']) read(held, name, pins.get(name));
  const requests = read(held, 'requests.json', pins.get('requests.json'));

  problem = 'Supply --project pointing to docs/examples/waymark from revision ' + revision + '.';
  const files = ['main.rg', 'flip.rg', 'riffglass.json', 'riffglass.lock.json'];
  const sources = Object.fromEntries(files.map(file => [file, read(project, file, saved.sources[file]).toString()]));
  problem = 'The evaluator has changed. Run this helper with the frozen scoring modules.';
  for (const file of ['waymark.mjs', 'transfer.mjs', 'directions.mjs']) {
    const bytes = readFileSync(new URL(file, import.meta.url));
    assert.equal(hash(bytes), saved.evaluator['benchmarks/authoring/' + file]);
  }

  problem = 'Could not reproduce the original compilation, rows, timing records and decision.';
  const inspected = inspectWaymark(sources);
  const cases = readWaymark(requests, saved.requestsSha256, inspected);
  const { arms, paired, goals, met, journalSha256 } = saved;
  const lines = [];
  const replay = compareWaymark(inspected, cases, null, saved, line => lines.push(line));
  assert.deepEqual(replay, { arms, paired, goals, met, journalSha256 });
  assert.equal(lines.length, cases.length * arms.length * 2);
  assert.ok(Buffer.from(lines.join('')).equals(trace));

  // A verified record and a successful study are separate outcomes.
  const { changes, refusals } = paired.combined;
  const counts = ({ n, both, neither, gains, losses, net }) =>
    ({ n, both, neither, gains: gains.length, losses: losses.length, net });
  console.log(json({ verified: true, revision, requests: cases.length, events: lines.length,
    arms: arms.map(({ arm, summary }) => ({ arm, ...summary.combined })),
    paired: { changes: counts(changes), refusals: counts(refusals) }, goals, met }).trimEnd());
}

try { verify(); }
catch {
  // Assertion diffs can contain held requests and complete replies.
  console.error(problem);
  process.exitCode = 1;
}
