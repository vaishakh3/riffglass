// Synthetic replay receipts and a four-picture card film. No gameplay capture.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { differences, measure, newDestination, readReplay, repair } from '../benchmarks/second-bell/deliver.mjs';
import { edits, replacement, shots } from '../benchmarks/second-bell/script.mjs';
import { prepareRender } from '../src/jobs.mjs';
import { hash, json, loadProject, version } from '../src/project.mjs';
import { verifyFilm } from '../src/verify-film.mjs';

function fixture(t) {
  // Match the CLI's canonical replay root, including macOS /var → /private/var.
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'riffglass-delivery-')));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return root;
}

function receipt(home) {
  const read = name => readFileSync(new URL('../benchmarks/second-bell/' + name, import.meta.url));
  const example = '../../docs/examples/tidelands/';
  const names = ['README.md', 'run.mjs', 'script.mjs', 'evidence.mjs', example + 'create-cut.mjs', example + 'second-bell.rg'];
  const scripts = Object.fromEntries(names.map(name => [name, hash(read(name))]));
  const base = join(home, 'base');
  mkdirSync(join(base, 'takes'), { recursive: true });
  const initial = read(example + 'main.rg') + '\n' + read(example + 'second-bell.rg');
  const inputs = {};
  for (const name of ['main.rg', 'ferry.rg', 'headland.rg', 'inlet.rg', 'score.rg', 'signals.rg', 'wharf.rg',
    'riffglass.json', 'riffglass.lock.json', 'route.json']) {
    const data = name === 'main.rg' ? initial : read(example + name);
    writeFileSync(join(base, name), data);
    inputs[name] = hash(data);
  }
  writeFileSync(join(base, 'takes/evening.take'), 'stand-in');
  const unchanged = { take: hash('stand-in'), samplePairs: 192000, game: hash('game'),
    soundtrack: hash('wav'), eveningService: hash('evening'),
    cues: [12, 36, 60, 84].map(frame => ({ frame, samplePair: frame * 2000 })) };
  const sources = [initial];
  for (const edit of edits) sources.push(replacement(sources.at(-1), edit).text);
  const states = sources.map((source, i) => {
    const edit = edits[i - 1], start = edit && 24 * shots.indexOf(edit.shot);
    return { revision: hash(source), fingerprint: hash('film' + source),
      changed: edit ? [edit.shot] : [], cameraAndLight: { changedRange: edit ? [start, start + 24] : null },
      constantsSha256: hash(JSON.stringify(unchanged)) };
  });
  const runs = ['english', 'file'].map(mode => {
    mkdirSync(join(home, mode));
    writeFileSync(join(home, mode, 'main.rg'), sources.at(-1));
    return { mode, states: structuredClone(states) };
  });
  const report = { scripts, edits, unchanged, runs, inputs };
  writeFileSync(join(home, 'report.json'), json(report));
  return report;
}

test('a paired replay binds every cumulative source and the copied take before any render', t => {
  const home = fixture(t);
  const report = receipt(home);
  const replay = readReplay(home);
  assert.deepEqual(replay.states.map(s => s.range), [null, [48, 72], [0, 24], [72, 96]]);
  assert.equal(hash(replay.states.at(-1).source), report.runs[1].states.at(-1).revision);
  for (const change of [
    r => { r.runs[0].states[1].fingerprint = hash('drift'); },
    r => { for (const run of r.runs) run.states[2].revision = hash('drift'); },
    r => { r.scripts['run.mjs'] = hash('drift'); },
  ]) {
    const wrong = structuredClone(report);
    change(wrong);
    writeFileSync(join(home, 'report.json'), json(wrong));
    assert.throws(() => readReplay(home));
  }
  writeFileSync(join(home, 'report.json'), json(report));
  writeFileSync(join(home, 'base/takes/evening.take'), 'new bytes');
  assert.throws(() => readReplay(home));
});

test('output cannot be inside the replay even through a linked parent', t => {
  const root = fixture(t);
  const replay = join(root, 'replay');
  mkdirSync(replay);
  assert.throws(() => newDestination(replay, join(replay, 'new')), /outside/);
  symlinkSync(replay, join(root, 'alias'), 'junction');
  assert.throws(() => newDestination(replay, join(root, 'alias/new')), /outside/);
  const out = join(root, 'fresh');
  newDestination(replay, out);
  assert.throws(() => newDestination(replay, out), { code: 'EEXIST' });
});

test('draws, retries, damaged checkpoints and stale hits are distinguishable on a tiny software film', async t => {
  const root = fixture(t);
  const old = process.env.RIFFGLASS_RENDER_WORKERS;
  process.env.RIFFGLASS_RENDER_WORKERS = '1';
  t.after(() => {
    if (old === undefined) delete process.env.RIFFGLASS_RENDER_WORKERS;
    else process.env.RIFFGLASS_RENDER_WORKERS = old;
  });
  writeFileSync(join(root, 'riffglass.json'), json({ format: 1, name: 'Test', entry: 'main.rg' }));
  writeFileSync(join(root, 'riffglass.lock.json'), json({ format: 1, toolchain: version, dependencies: [] }));
  const source = `sound Bell = tone(490, 0.4s)
video Film {
    sequence [
        card("West", "I", 1s).shot("buoy"),
        card("East", "II", 1s).score(Bell).shot("bridge")
    ]
}
export Film to "film/test.mp4" at 2fps
`;
  writeFileSync(join(root, 'main.rg'), source);
  const options = { pngOnly: true, size: '96x64' };
  const original = loadProject(root);
  const before = measure(original, prepareRender(original, original.target('Film'), options));
  assert.deepEqual(before.drawn, [0, 1, 2, 3]);
  writeFileSync(join(root, 'main.rg'), source.replace('East', 'Pier'));
  const project = loadProject(root);
  const prepared = prepareRender(project, project.target('Film'), options);
  const first = measure(project, prepared);
  assert.deepEqual(differences(before, first, [2, 4]), {
    range: [2, 4], changed: 2, missed: [], spill: [], failedHits: [], unchangedRedraws: 2 });
  const warm = measure(project, prepared);
  assert.equal(warm.reusedFrames, 4);
  assert.equal(warm.reusedDelivery, true);
  assert.deepEqual(differences(first, warm, [2, 4]).missed, [2, 3]);
  const repaired = repair(project, prepared, warm, 2, 0);
  assert.equal(repaired.staleHit, false);
  assert.deepEqual(repaired.pass.drawn, [2]);
  assert.equal(repaired.pass.frameDigest, first.frameDigest);
  if (process.env.RIFFGLASS_MEDIA_TEST === '1') {
    const movie = measure(project, prepareRender(project, project.target('Film'), { ...options, pngOnly: false }));
    assert.equal(movie.reusedFrames, 4);
    const check = await verifyFilm(root, movie.manifest, { compare: true });
    assert.equal(check.comparison.frameDigest, first.frameDigest);
    assert.equal(check.video.frames, 4);
    assert.equal(check.audio.samples, 96000);
  }
  const bridge = prepareRender(project, project.target('Film'), { ...options, shot: 'bridge' });
  const control = measure(project, bridge);
  assert.deepEqual(control.range, [2, 4]);
  assert.equal(control.reusedFrames, 2);
  // A valid but wrong picture and matching sidecar can pass the native
  // checkpoint test. Independent comparison must still detect that hit.
  const name = warm.sequence + '/frame-000002.png';
  const donor = project.read(warm.sequence + '/frame-000000.png');
  project.write(name, donor);
  project.write(name + '.sha256', hash(donor));
  const stale = measure(project, bridge);
  const diff = differences(control, stale);
  assert.deepEqual(diff.failedHits, [2]);
  assert.deepEqual(diff.spill, [2]);
  assert.equal(stale.reusedDelivery, false);
});
