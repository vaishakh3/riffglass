import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { createGamePictureKey } from '../src/authored-player.mjs';
import { createCore } from '../src/core.mjs';
import { design, flags, games, harness, live, names, program, sha, sources } from '../benchmarks/game-steps-3/plan.mjs';
import { summarize } from '../benchmarks/game-steps-3/summary.mjs';

test('each round pairs all four routes and balances each position and ordered neighbor', () => {
  for (const game of Object.keys(games)) {
    const { sequence, warm } = design(game);
    assert.equal(warm.length, 12);
    const rounds = sequence.match(/.{4}/g);
    assert.equal(rounds.length, 8);
    const edges = new Map();
    for (const row of rounds) {
      assert.deepEqual([...row].sort(), Object.keys(names));
      for (let i = 0; i < 3; i++) {
        const edge = row.slice(i, i + 2);
        edges.set(edge, (edges.get(edge) ?? 0) + 1);
      }
    }
    assert.equal(edges.size, 12);
    for (const count of edges.values()) assert.equal(count, 2);
    for (const key of Object.keys(names)) for (let i = 0; i < 4; i++) {
      assert.equal(rounds.filter(row => row[i] === key).length, 2);
    }
  }
});

test('the separate live pass notices a changed detail mesh and a shifted pose without changing the take', () => {
  const core = createCore();
  const full = [{ kind: 'box', size: [1, 1, 1], center: [0, 0, 0], color: '#cc3366' }];
  function sample(mesh, scale = 1) {
    function start() {
      let tick = 0;
      const snapshot = () => ({ tick, scene: {
        objects: [{ id: 'cube', full, mesh, position: [0, tick * scale, 0], yaw: tick, scale: 1 }],
      } });
      return { snapshot, step() { tick++; return snapshot(); } };
    }
    return live({ createGamePictureKey, core, start, inputs: [{}, {}, {}] });
  }
  const baseline = sample(full);
  assert.equal(baseline.frames, 4);
  assert.deepEqual(baseline, sample(structuredClone(full)));
  assert.notEqual(baseline.digest, sample([{ ...full[0], color: '#ff0000' }]).digest);
  assert.notEqual(baseline.digest, sample(full, 1.001).digest);
});

test('only hints on bound calls and methods can disappear from the executable digest', () => {
  const call = { kind: 'call', builtin: 'round' };
  const method = { kind: 'method', name: 'project', target: { type: 'View3D' } };
  const before = program(JSON.stringify([call, method]));
  const after = program(JSON.stringify([{ ...call, dispatch: 1 }, { ...method, dispatch: 2 }]));
  assert.deepEqual(after, { ...before, compact: 1, interaction: 1, bytes: before.bytes + 26 });
  assert.throws(() => program(JSON.stringify({ ...method, dispatch: 3 })), /Unknown/);
  for (const object of [{}, { kind: 'call', binding: 'user' }, { ...method, variant: 'Some' }]) {
    assert.notEqual(program(JSON.stringify(object)).digest, program(JSON.stringify({ ...object, dispatch: 1 })).digest);
  }
});

function synthetic(game) {
  const [ticks, tickRate, inputSha256] = games[game], { warm, sequence } = design(game);
  const finalState = sha('state'), results = {};
  for (const key of Object.keys(names)) {
    const trials = Array.from({ length: 8 }, (_, i) => ({
      order: i * 4 + sequence.slice(i * 4, i * 4 + 4).indexOf(key) + 1,
      finalState, cpuMs: key === 'B' ? 90 : key === 'C' && i < 6 ? 120 : 100,
      elapsedMs: 1000, positiveHeapBytesPerTick: 1000, heapDrops: 4,
      samples: Array.from({ length: ticks }, (_, j) => j < 0.9 * ticks ? 1 : key === 'D' ? 4 : 2),
    }));
    const compact = Number('CD'.includes(key)), interaction = Number(key === 'D');
    results[key] = { program: { digest: sha('language'), compact, interaction, bytes: 100 + 13 * (compact + interaction) },
      source: sources[key].core, version: sha(game + key), ticks, tickRate, trials,
      hashes: { take: sha('take'), replay: sha('replay'), final: sha('last'), checkpointHash: 'trajectory/1' },
      live: { digest: sha('poses'), frames: ticks + 1, objects: 1000 } };
  }
  return { game, format: 'riffglass.game-step-study/2', finalState, warm, sequence, inputSha256, sources: structuredClone(sources),
    host: { flags, node: process.version, v8: 'v8', cpu: 'synthetic', arch: 'x64', platform: 'test', timer: 'threadCpuUsage' },
    results, harness: harness() };
}

test('report retains regressions and fails closed on invalid evidence', t => {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-game-steps-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const save = (run, digest = sha(JSON.stringify(run))) => {
    const data = gzipSync(JSON.stringify({ sha256: digest, run }));
    writeFileSync(join(dir, run.game + '.json.gz'), data);
  };
  const report = () => summarize(dir);
  assert.throws(report, /six complete/);
  for (const game of Object.keys(games)) save(synthetic(game));
  const result = report().games.Tidelands;
  assert.equal(report().screen.dispatch.passes, true);
  assert.deepEqual(report().screen.classified.higherCPU, Object.keys(games));
  assert.deepEqual(report().screen.interaction.higherP95, Object.keys(games));
  assert.equal(result.classifiedVsDispatch.cpuMs.higher, 8);
  assert.equal(result.interactionVsClassified.cpuMs.lower, 6);
  assert.equal(result.dispatch.cpuMs.ratio, 0.9);
  assert.equal(result.dispatch.cpuMs.trend, 'lower');
  assert.equal(result.classified.cpuMs.trend, 'higher');
  assert.equal(result.interaction.p95Ms.trend, 'higher');
  assert.equal(result.interaction.p95Ms.ratio, 2);
  assert.equal(result.interaction.cpuMs.trend, 'mixed');
  for (const change of [
    x => { x.inputSha256 = sha('changed'); },
    x => { x.harness = sha('changed'); },
    x => { x.results.C.source = sha('changed'); },
    x => { x.sources.D.compiler = sha('changed'); },
    x => { x.results.A.program.compact++; },
    x => { x.results.B.program.bytes++; },
    x => { x.results.C.program.interaction++; },
    x => { x.results.D.program.digest = sha('changed'); },
    x => { x.results.D.program.compact++; },
    x => { x.results.D.hashes.take = sha('changed'); },
    x => { x.results.B.hashes.final = sha('changed'); },
    x => { x.results.A.live.digest = sha('changed'); },
    x => { x.sequence = x.sequence.slice(1); },
    x => { x.results.B.trials[3].cpuMs = -1; },
    x => { x.results.C.trials[1].samples.pop(); },
    x => { x.results.C.trials[0].samples[0] = null; },
    x => { x.results.A.trials.pop(); },
    x => { x.results.C.trials.reverse(); },
    x => { x.results.C.error = 'failed'; },
  ]) {
    const data = synthetic('Aphelion');
    change(data);
    save(data);
    assert.throws(report, String(change));
  }
  save(synthetic('Aphelion'), sha('corrupt'));
  assert.throws(report, /Damaged/);
  save(synthetic('Aphelion'));
  writeFileSync(join(dir, 'Rimepost.error'), 'failed');
  assert.throws(report, /six complete/);
});
