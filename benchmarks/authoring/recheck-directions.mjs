// Post hoc development replay. No new test set, candidate selection or timing claims.
// Run from the pinned SDK tree. See docs/benchmarks/authoring/directions/templates/RECHECK.md.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { openProject } from '../../src/api.mjs';
import { hash, json } from '../../src/project.mjs';
import { compareArms, fixtureFiles, readDirections } from './directions.mjs';
import { fixtures, inspectProject, readTransfer, scoreTransfer, sdkDigest } from './transfer.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const docs = join(root, 'docs/benchmarks/authoring/directions');
const revision = '6553f112424cfbe1bce8af73eae4fb2c30859420';
const previous = 'c4c329a2b553da3393a2e0b83eaa14cda16f33ad';
const references = [
  ['breeze', '', 'breeze', '547fc75839e2f6c1f154a6d77f3249163a7ae8828c241bb3111e9bb93fcd1b15'],
  ['transfer', 'transfer', 'transfer', 'a21cfc2046bf7a267dcf771602838267a71f944a590c7fffd56bac2d145bc4d6'],
  ['templates', 'templates', 'results', '874ec555d5d9b8de2b943915428c0bb3ab4a30b68116c83445d0e5090337f7e5'],
];

function resolver(files) {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-recheck-'));
  try {
    for (const [name, text] of files) {
      const path = resolve(dir, name);
      assert.ok(path.startsWith(dir + sep) && !name.startsWith('@'));
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text, { flag: 'wx' });
    }
    const project = openProject(dir);
    return (target, request) => project.proposeControl(target, request);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function transferRows(bytes, published, starters) {
  const cases = readTransfer(bytes, { starters }), rows = [];
  for (const [target, scene] of Object.entries(fixtures({ starters }))) {
    const project = inspectProject(target, scene);
    const files = Object.fromEntries([...scene.files].map(([name, source]) => [name, hash(source)]));
    assert.deepEqual({ files, values: project.values, targets: project.targets }, published.sources[target]);
    const propose = resolver(scene.files);
    for (const { id, request, expect } of cases.filter(c => c.target === target)) {
      const response = propose(target, request);
      rows.push({ id, target, expect, requestSha256: hash(request), response, ...scoreTransfer(project, expect, response) });
      if (response.status === 'proposed') global.gc?.();
    }
  }
  return rows;
}

function compare(rows, prior) {
  const old = new Map(prior.rows.map(r => [r.id, r]));
  assert.equal(old.size, prior.rows.length);
  assert.equal(rows.length, old.size);
  const gains = [], losses = [], wrongProposals = [], missedEdits = [], failedRefusals = [], byTarget = {};
  const declineReasons = {};
  for (const r of rows) {
    const a = old.get(r.id);
    assert.ok(a, 'Unexpected or duplicate request');
    old.delete(r.id);
    for (const key of ['requestSha256', 'expect', 'target']) assert.deepEqual(r[key], a[key]);
    assert.ok(['proposed', 'declined'].includes(r.response.status), 'SDK did not provide a decision');
    const counts = byTarget[r.target ?? 'Breeze'] ??=
      { edits: 0, earlier: 0, strict: 0, blocked: 0, earlierRefusals: 0, refused: 0 };
    if (r.expect) {
      counts.edits++;
      if (a.strict) counts.earlier++;
      if (r.strict) counts.strict++;
      else missedEdits.push(r.id);
      if (r.response.status === 'declined') {
        const { reason } = r.response;
        declineReasons[reason] = (declineReasons[reason] ?? 0) + 1;
      }
    } else {
      counts.blocked++;
      if (a.strict) counts.earlierRefusals++;
      if (r.strict) counts.refused++;
      else failedRefusals.push(r.id);
    }
    if (r.strict !== a.strict) (r.strict ? gains : losses).push(r.id);
    if (r.response.status === 'proposed' && !r.strict) wrongProposals.push(r.id);
  }
  return { attempts: rows.length, byTarget, gains, losses, missedEdits, declineReasons, wrongProposals, failedRefusals,
    rowsSha256: hash(JSON.stringify(rows)) };
}

function recheck() {
  const sdk = sdkDigest(root);
  assert.equal(sdk, 'ce49bb66e4f3976f59000ed0fa5911a1afd1afa3150ea6b0acc2f4d987c8d9d9', 'Use SDK ' + revision);
  const inputs = ['package-lock.json', 'benchmarks/authoring/directions.mjs', 'benchmarks/authoring/transfer.mjs',
    'docs/examples/breeze/create.mjs', 'docs/examples/solstice-campaign/create.mjs'];
  const implementation = Object.fromEntries(inputs.map(path => [path, hash(readFileSync(join(root, path)))]));
  assert.equal(hash(JSON.stringify(implementation)), '474c6e45bd0993cca16123565c2a7dfdc0008f0bb1e9dbee548aa30e7b819b90',
    'Use the pinned scorers, project generators and package lock');
  const details = {}, suites = {};
  for (const [suite, folder, reference, digest] of references) {
    const requests = readFileSync(join(docs, folder, 'requests.json'));
    const raw = readFileSync(join(docs, 'templates', reference + '.json'));
    assert.equal(hash(raw), digest, 'Changed comparison report');
    const published = JSON.parse(raw);
    assert.equal(published.revision, previous);
    assert.equal(published.requestsSha256, hash(requests));
    const arms = {};
    function retain(arm, rows) {
      const prior = published.arms.find(item => item.arm === arm);
      arms[arm] = compare(rows, prior);
      details[suite + '/' + arm] = rows;
    }
    if (suite === 'breeze') {
      const { files, entry } = fixtureFiles();
      for (const { arm, files: hashes, rows } of compareArms(readDirections(requests), files, entry)) {
        assert.deepEqual(hashes, published.arms.find(item => item.arm === arm).files);
        retain(arm, rows.map(({ elapsedNs, ...row }) => row));
      }
    } else retain('candidate', transferRows(requests, published, suite === 'templates'));
    suites[suite] = { requestsSha256: hash(requests), referenceSha256: digest, arms };
  }
  const report = { format: 'riffglass.directionsRecheck/1', postHoc: true, revision, sdk, previous,
    evaluator: hash(readFileSync(new URL(import.meta.url))), implementation, suites };
  return { report, details };
}

const string = { type: 'string' };
const { values: { out, verify, rows } } = parseArgs({ options: { out: string, verify: string, rows: string } });
assert.ok(Boolean(out) !== Boolean(verify), 'Use --verify REPORT or --out REPORT, optionally --rows FILE');
const { report, details } = recheck();
if (verify) assert.ok(readFileSync(verify, 'utf8') === json(report), 'Post hoc recheck differs');
else writeFileSync(out, json(report), { flag: 'wx' });
if (rows) writeFileSync(rows, json(details), { flag: 'wx' });
for (const [suite, { arms }] of Object.entries(report.suites)) {
  for (const [arm, s] of Object.entries(arms)) {
    for (const [target, c] of Object.entries(s.byTarget)) {
      console.log(suite, arm, target, 'edits', c.earlier, '->', c.strict + '/' + c.edits, 'refusals', c.refused + '/' + c.blocked);
    }
    if (s.losses.length || s.wrongProposals.length || s.failedRefusals.length) process.exitCode = 1;
  }
}
