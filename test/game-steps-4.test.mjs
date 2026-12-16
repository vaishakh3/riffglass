import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { loadProject } from '../src/project.mjs';
import { prove } from '../benchmarks/game-steps-4/proof.mjs';
import { commandInput, validateCommands } from '../src/game-recording.mjs';
import { engines, filename, flags, harness, input, readings, routes, schedule, sha, trialReference, warmups } from '../benchmarks/game-steps-4/plan.mjs';
import { decide, summarize } from '../benchmarks/game-steps-4/summary.mjs';

const jobs = schedule();

test('six mirror-balanced passes cover all nine traces in separate consecutive processes', () => {
  assert.equal(jobs.length, 108);
  assert.equal(routes.length, 9);
  assert.equal(routes.filter(r => r.section === 'alternate').length, 6);
  assert.equal(new Set(routes.map(r => r.input)).size, 9);
  assert.equal(new Set(jobs.map(filename)).size, jobs.length);
  for (const route of routes) {
    const pairs = jobs.filter(j => j.id === route.id);
    assert.equal(pairs.length, 12);
    for (const order of ['AD', 'DA']) assert.equal(pairs.filter(j => j.pair === order).length, 6);
    for (let pass = 1; pass <= 6; pass++) {
      const [first, second] = pairs.filter(j => j.pass === pass);
      assert.equal(second.index, first.index + 1);
      assert.equal(first.key + second.key, first.pair);
    }
    if (!route.script) assert.equal(validateCommands(input('', route)), route.ticks);
  }
  for (const pass of [1, 3, 5]) {
    const labels = n => jobs.filter(job => job.pass === n).map(job => job.id + job.key);
    assert.deepEqual(labels(pass), labels(pass + 1).reverse());
  }
});

test('the timed function stays byte-for-byte equal to the earlier measurement', () => {
  const body = study => readFileSync(new URL('../benchmarks/game-steps-' + study + '/loop.mjs', import.meta.url), 'utf8')
    .match(/^function run\(\{ start, inputs \}\) \{[\s\S]*?^\}$/m)[0];
  assert.equal(body(3), body(4));
});

function synthetic(job, frozen) {
  const route = routes.find(r => r.id === job.id);
  const { game, ticks } = route;
  const a = job.key === 'A', old = route.id === 'trial' ? trialReference : null;
  const host = { node: 'v24.22.3', v8: 'test', cpu: 'synthetic', platform: 'linux', arch: 'x64',
    affinity: '0', flags, timer: 'threadCpuUsage' };
  const finalState = old?.finalState ?? sha(route.id);
  const source = engines[job.key];
  const plan = { digest: sha(game), bytes: a ? 1000 : 1026, compact: a ? 0 : 1, interaction: a ? 0 : 1 };
  const value = a ? 1 : 0.8;
  const trial = () => ({ samples: Array.from({ length: ticks },
    (_, i) => i < Math.ceil(ticks * 0.95) - 1 ? value / 2 : value),
    elapsedMs: 999, cpuMs: value * 500, positiveHeapBytesPerTick: 123, heapDrops: 1, finalState });
  const record = { format: 'riffglass.game-confirmation/1', harness: frozen, job, pid: job.index, host, route,
    source: source.core, compiler: source.compiler, version: sha(game + job.key), full: plan, player: plan,
    warm: Array.from({ length: warmups }, trial), measured: Array.from({ length: readings }, trial) };
  if (job.pass === 1) {
    const pictures = { frames: ticks + 1, objects: ticks + 1, digest: old?.pictures ?? sha('view') };
    const recorded = { take: old?.take ?? sha('take'), replay: old?.replay ?? sha('replay'),
      checkpointHash: 'trajectory/1', final: old?.checkpoint ?? sha('last') };
    record.proof = { recorded, pictures, ordinary: { pictures, finalState }, oldDigest: plan.digest,
      fallback: { pictures, finalState }, packageSize: { digest: sha(job.key), bytes: 1000000, gzip: 300000 } };
  }
  return JSON.parse(JSON.stringify(record));
}

test('all process records count, with one vote per pair and explicit package and tail vetoes', t => {
  const frozen = harness();
  const dir = mkdtempSync(join(tmpdir(), 'steps4-synthetic-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  function save(r, digest = sha(JSON.stringify(r))) {
    writeFileSync(join(dir, filename(r.job)), gzipSync(JSON.stringify({ sha256: digest, record: r })));
  }
  for (const job of jobs) save(synthetic(job, frozen));
  const analyze = () => summarize(dir);
  const initial = analyze();
  assert.equal(initial.decision.status, 'confirm');
  assert.equal(initial.decision.wins.length, 6);
  const row = initial.routes.coast;
  assert.equal(row.p95Ms.lower, 6);
  assert.ok(Math.abs(row.p95Ms.ratio - 0.8) < 1e-9);
  assert.equal(row.arms.A.details.heapDrops, 12);
  assert.equal(row.arms.A.details.medianP95Ms, 1);
  assert.equal(row.arms.A.details.medianStepMs, 0.5);
  const job = jobs.find(j => j.key === 'D' && j.id === 'trial' && j.pass === 1);
  function change(edit) {
    const r = synthetic(job, frozen);
    edit(r);
    save(r);
  }
  change(r => { for (const trial of r.measured) trial.samples.fill(1.6); });
  const mixed = analyze();
  assert.equal(mixed.decision.status, 'inconclusive');
  assert.ok(mixed.routes.trial.p95Ms.ratio < 1.05);
  assert.deepEqual(mixed.routes.trial.p95Ms.spikes, [1]);
  change(r => { r.proof.packageSize.gzip += 4097; });
  assert.equal(analyze().decision.status, 'no-go');
  change(r => { r.proof.packageSize.bytes += 16385; });
  assert.equal(analyze().decision.status, 'no-go');
  for (const edit of [
    r => { r.measured.pop(); }, r => { r.warm[0].finalState = sha('mismatch'); },
    r => { r.measured[0].samples.pop(); }, r => { r.measured[0].elapsedMs = 1; },
    r => { r.host.affinity = '0-1'; }, r => { r.compiler = sha('other compiler'); },
    r => { r.route.input = sha('route'); }, r => { r.proof.recorded.replay = sha('replay changed'); },
    r => { r.proof.fallback.pictures.digest = sha('different mesh'); }, r => { r.player.bytes++; },
    r => { r.proof.oldDigest = sha('unmarked'); },
  ]) {
    change(edit);
    assert.throws(analyze);
  }
  save(synthetic(job, frozen), sha('broken'));
  assert.throws(analyze, /Damaged record/);
  save(synthetic(job, frozen));
  renameSync(join(dir, filename(job)), join(dir, 'partial.error'));
  assert.throws(analyze, /partial/);
  const rows = structuredClone(initial.routes);
  rows.keys.cpuMs.AD = 1.11;
  assert.equal(decide(rows).status, 'inconclusive');
  rows.keys.cpuMs.AD = 0.91;
  for (const id of ['deck', 'banks', 'ridge', 'keys']) rows[id].cpuMs.win = false;
  assert.equal(decide(rows).status, 'inconclusive');
  Object.assign(rows.tour.p95Ms, { ratio: 1.06, higher: 5 });
  assert.equal(decide(rows).status, 'no-go');
  Object.assign(rows.tour.p95Ms, { ratio: 1.06, higher: 4 });
  assert.equal(decide(rows).status, 'inconclusive');
  rows.shoal.p95Ms.spikes = [2, 3, 4];
  assert.equal(decide(rows).status, 'no-go');
});

test('the package, live picture and unmarked fallback checks run on a tiny synthetic stage', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'steps4-stage-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  writeFileSync(join(dir, 'riffglass.json'), JSON.stringify({ format: 1, name: 'Bead', entry: 'main.rg' }));
  writeFileSync(join(dir, 'riffglass.lock.json'), JSON.stringify({ format: 1, toolchain: '0.1.0', dependencies: [] }));
  writeFileSync(join(dir, 'main.rg'), `
input Block: Mesh = box(0.2m, 0.2m, 0.2m)
record Position(n: Int)
system move(s: Position, input: WorldInput) -> Position {
    if input.action { return Position(s.n + 1) }
    return s
}
fn draw(s: Position) -> Scene3D {
    let eye = perspective(point3(1m, 2m, 3m), point3(0m, 0m, 0m))
    return scene3d([object3d("bead", Block, point3(s.n * 0.1m, 0m, 0m))], eye)
}
game Bead { initial = Position(0) step = move draw = draw tickRate = 30 }
export Bead to "bead.html"
`);
  const plan = loadProject(dir).game('Bead');
  const commands = [{ ticks: 1, keys: [] }, { ticks: 2, keys: ['action'] }];
  const inputs = commands.flatMap(command => Array(command.ticks).fill(commandInput(command)));
  const proof = await prove(name => import('../src/' + name + '.mjs'), plan, commands, inputs);
  assert.equal(proof.pictures.frames, 4);
  assert.deepEqual(proof.ordinary.pictures, proof.pictures);
  assert.deepEqual(proof.fallback, proof.ordinary);
  assert.equal(proof.recorded.checkpointHash, 'trajectory/1');
  assert.ok(proof.packageSize.bytes > proof.packageSize.gzip);
});
