// Development replay only. Keep the original frozen studies and their observers intact.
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
const referenceSha256 = '58eee660cb1c3d95c8f6f73b17afacfcd1f3fefa7d168e348996899b6934818c';

function resolver(files) {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-directions-'));
  try {
    for (const [name, text] of files) {
      const path = resolve(dir, name);
      assert.ok(path.startsWith(dir + sep) && !name.startsWith('@'));
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text, { flag: 'wx' });
    }
    const project = openProject(dir);
    return (target, request) => observe(project, target, request);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// Snapshot each result before the next call. Keep exceptions and missing decisions in the denominator.
export function observe(project, target, request) {
  try {
    const reply = project.proposeControl(target, request);
    const response = reply && JSON.parse(JSON.stringify(reply));
    if (response?.status === 'proposed' ||
        (response?.status === 'declined' && scoreTransfer({ target }, null, response).strict)) return response;
    return { status: 'error', code: 'InvalidResponse' };
  } catch (error) {
    return { status: 'error', code: error?.code ?? 'Error', message: String(error?.message ?? error).slice(0, 500) };
  }
}

// Reconstruct the later SDK's strict successes from *its* complete miss lists.
// The older rows in templates/{breeze,transfer,results}.json describe different SDKs.
export function comparePublic(cases, rows, prior) {
  const pending = new Map(cases.map(c => [c.id, c]));
  assert.equal(pending.size, cases.length);
  assert.equal(rows.length, prior.attempts);
  const misses = new Set(prior.missedEdits);
  const failures = new Set(prior.failedRefusals);
  const byTarget = {};
  for (const { id, expect, target, requestSha256, strict } of rows) {
    const c = pending.get(id);
    assert.ok(c, 'Unknown or repeated request ' + id);
    pending.delete(id);
    assert.deepEqual([target, expect, requestSha256], [c.target, c.expect, hash(c.request)]);
    assert.equal(typeof strict, 'boolean');
    const t = byTarget[target ?? 'Breeze'] ??=
      { edits: 0, earlier: 0, strict: 0, blocked: 0, earlierRefusals: 0, refused: 0 };
    if (expect !== null) {
      t.edits++;
      if (!misses.has(id)) t.earlier++;
      if (strict) t.strict++;
    } else {
      t.blocked++;
      if (!failures.has(id)) t.earlierRefusals++;
      if (strict) t.refused++;
    }
  }
  assert.equal(pending.size, 0, 'Missing public request');
  for (const [name, t] of Object.entries(byTarget)) {
    const b = prior.byTarget[name];
    assert.deepEqual([t.edits, t.earlier, t.blocked, t.earlierRefusals], [b.edits, b.strict, b.blocked, b.refused]);
  }
  const ids = predicate => rows.filter(predicate).map(r => r.id).sort();
  const wasMiss = r => (r.expect === null ? failures : misses).has(r.id);
  const proposed = r => r.response.status === 'proposed';
  const sum = key => Object.values(byTarget).reduce((n, t) => n + t[key], 0);
  return {
    attempts: rows.length, edits: sum('edits'), earlier: sum('earlier'),
    literal: rows.filter(r => r.expect !== null && r.literal).length, strict: sum('strict'),
    blocked: sum('blocked'), refused: sum('refused'), byTarget,
    gains: ids(r => wasMiss(r) && r.strict), losses: ids(r => !wasMiss(r) && !r.strict),
    missedEdits: ids(r => r.expect !== null && !r.strict), failedRefusals: ids(r => r.expect === null && !r.strict),
    wrongProposals: ids(r => proposed(r) && !r.literal), failedChecks: ids(r => r.checks?.errors.length),
    wrongOrUnsafe: ids(r => proposed(r) && !r.strict), collateral: ids(r => r.checks?.collateral?.length),
    errors: ids(r => r.response.status === 'error'), rowsSha256: hash(JSON.stringify(rows)),
  };
}

export function regressed(a) {
  return [a.losses, a.failedRefusals, a.wrongOrUnsafe, a.errors].some(ids => ids.length);
}

function replay() {
  const raw = readFileSync(join(docs, 'templates/recheck.json'));
  assert.equal(hash(raw), referenceSha256, 'Published post hoc recheck changed');
  const prior = JSON.parse(raw);
  for (const [file, digest] of Object.entries(prior.implementation)) {
    assert.equal(hash(readFileSync(join(root, file))), digest, 'Pinned input changed ' + file);
  }
  const arms = {}, details = {};
  for (const [label, suite, folder, source] of [
    ['D1', 'breeze', '', 'breeze'], ['D2', 'transfer', 'transfer', 'transfer'], ['D3', 'templates', 'templates', 'results'],
  ]) {
    const reference = prior.suites[suite];
    const requests = readFileSync(join(docs, folder, 'requests.json'));
    const evidence = readFileSync(join(docs, 'templates', source + '.json'));
    assert.equal(hash(requests), reference.requestsSha256);
    assert.equal(hash(evidence), reference.referenceSha256);
    const published = JSON.parse(evidence);
    const options = { starters: label === 'D3' };
    const cases = label === 'D1' ? readDirections(requests) : readTransfer(requests, options);
    function save(arm, rows) {
      const key = label === 'D1' ? label + '.' + arm : label;
      arms[key] = comparePublic(cases, rows, reference.arms[arm]);
      details[key] = rows;
    }
    if (label === 'D1') {
      const breeze = fixtureFiles();
      for (const { arm, files, rows } of compareArms(cases, breeze.files, breeze.entry, resolver)) {
        assert.deepEqual(files, published.arms.find(a => a.arm === arm).files);
        save(arm, rows.map(({ elapsedNs, ...row }) => row));
      }
    } else {
      const rows = [];
      for (const [target, scene] of Object.entries(fixtures(options))) {
        const project = inspectProject(target, scene);
        const files = Object.fromEntries([...scene.files].map(([name, text]) => [name, hash(text)]));
        assert.deepEqual({ files, values: project.values, targets: project.targets }, published.sources[target]);
        const propose = resolver(scene.files);
        for (const { id, request, expect } of cases.filter(c => c.target === target)) {
          const response = propose(target, request);
          rows.push({ id, target, expect, requestSha256: hash(request), response, ...scoreTransfer(project, expect, response) });
          if (response.status === 'proposed') global.gc?.();
        }
      }
      save('candidate', rows);
    }
  }
  const report = { format: 'riffglass.publicDirections/1', postHoc: true, reference: prior.revision,
    referenceSha256, sdk: sdkDigest(root), evaluator: hash(readFileSync(new URL(import.meta.url))), arms };
  return { report, details };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const string = { type: 'string' };
  const { values: { out, verify, rows } } = parseArgs({ options: { out: string, verify: string, rows: string } });
  assert.ok(!(out && verify), 'Use at most one of --out or --verify');
  const { report, details } = replay();
  if (verify) assert.ok(readFileSync(verify, 'utf8') === json(report), 'Public direction replay differs');
  if (out) writeFileSync(out, json(report), { flag: 'wx' });
  if (rows) writeFileSync(rows, json(details), { flag: 'wx' });
  for (const [label, a] of Object.entries(report.arms)) {
    console.log(label, 'edits', a.earlier, '->', a.strict + '/' + a.edits, 'refusals', a.refused + '/' + a.blocked,
      'wrong or unsafe', a.wrongOrUnsafe.length, 'errors', a.errors.length);
    for (const field of ['gains', 'losses', 'missedEdits', 'failedRefusals', 'wrongProposals', 'failedChecks', 'errors']) {
      if (a[field].length) console.log(' ', field, a[field].join(' '));
    }
    if (regressed(a)) process.exitCode = 1;
  }
}
