// Reduce the three paired portrait studies. Only opens JSON reports and manifests.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const models = ['brows', 'eyes', 'face', 'hair', 'oral', 'outfit'];
const sum = (rows, key) => rows.reduce((n, r) => n + r[key], 0);
const peak = (rows, read) => Math.max(...rows.map(read));
const digest = value => assert.match(value, /^[0-9a-f]{64}$/);
function count(n) {
  assert.ok(Number.isSafeInteger(n) && n >= 0 && n <= 1e9, 'Invalid count');
  return n;
}
function error(n, limit = Infinity) {
  assert.ok(Number.isFinite(n) && n >= 0 && n <= limit, 'Invalid measurement');
  return n;
}

function verify({ identity, take, speech, replay, portable }) {
  for (const report of [replay, portable]) {
    assert.equal(report.revision, '187', 'Expected Three.js r187');
    assert.equal(report.parts, 28);
  }
  assert.equal(replay.validator, '2.0.0-dev.3.10', 'Unexpected validator version');
  digest(replay.glb);
  assert.equal(portable.glb, replay.glb, 'Missing or mismatched GLB digest');
  digest(identity.sha256);
  assert.match(identity.id, /^[a-z][a-z0-9-]{0,31}$/);
  assert.equal(take.identity.id, identity.id, 'Wrong project actor');
  assert.equal(take.identity.sha256, identity.sha256, 'Wrong project identity');
  assert.equal(replay.actor, identity.id, 'Wrong replay actor');
  assert.equal(replay.identity, identity.sha256, 'Wrong replay identity');
  assert.ok(typeof speech.line === 'string' && speech.line.trim());
  assert.equal(replay.line, speech.line, 'Wrong dialogue');
  assert.deepEqual(Object.keys(replay.models).sort(), models);
  assert.deepEqual(Object.keys(take.models).sort(), models);
  let corners = 0;
  for (const name of models) {
    const model = take.models[name];
    digest(model.sha256);
    assert.equal(replay.models[name], model.sha256, 'Wrong replay model ' + name);
    assert.equal(identity.models[name].sha256, model.sha256, 'Changed identity model ' + name);
    assert.equal(identity.models[name].triangles, model.triangles, 'Changed triangle count');
    corners += 3 * count(model.triangles);
  }
  assert.ok(corners > 0);
  assert.deepEqual([take.fps, take.frames, replay.displayed, replay.repeated], [24, 120, 120, 243]);
  assert.ok(count(replay.stored) >= 121);
  assert.equal(replay.errors, 0, 'GLB validation failed');
  for (const key of ['warnings', 'infos', 'edges', 'seals', 'blinks']) count(replay[key]);
  assert.equal(replay.seals, take.closedLipFrames.length);
  assert.equal(replay.blinks, take.fullBlinkFrames.length);
  const edges = speech.phones.filter(p => ['b', 'm', 'p'].includes(p.phone))
    .flatMap(p => [count(p.startSample), count(p.endSample)]);
  assert.equal(replay.edges, new Set(edges).size, 'Wrong contact count');
  error(replay.maxSealError);
  for (const group of ['stored', 'displayed', 'hold']) error(replay.maxErrors[group].weights);

  const rows = portable.samples;
  assert.equal(new Set(rows.map(r => r.frame)).size, 6, 'Wrong frame selection');
  assert.deepEqual(rows.map(r => r.frame), [0, take.lipContact.widestOpening.frame,
    take.closedLipFrames[0] ?? 27, take.fullBlinkFrames[0] ?? 40, 104, 119], 'Wrong frame selection');
  assert.deepEqual(portable.tangentTargets['face/Face'], { exported: 8, loaded: 0 });
  for (const row of rows) {
    assert.ok(count(row.frame) < take.frames, 'Invalid frame');
    assert.equal(row.corners, corners, 'Unexpected indexed corner count');
    for (const key of ['maxMetres', 'maxNormalVector', 'maxWeight']) error(row[key]);
    const maps = row.normalMaps, face = maps.parts['face/Face'];
    assert.deepEqual([maps.width, maps.height], [540, 960]);
    assert.ok(face.normalMap && count(face.visiblePixels) > 0 && face.visiblePixels <= maps.width * maps.height);
    for (const stats of [face.stock, face.assisted]) {
      assert.equal(count(stats.validPixels) + count(stats.invalidPixels), face.visiblePixels, 'Face coverage mismatch');
      assert.ok(count(stats.overOneDegree) <= stats.validPixels, 'Impossible angular count');
      assert.ok(stats.validPixels, 'No valid shading directions');
      assert.equal(error(stats.maxDegrees, 180) > 1, stats.overOneDegree > 0, 'Inconsistent angular maximum');
    }
  }
}

export function totals(pairs) {
  assert.equal(pairs.length, 3, 'Expected three actors');
  const actors = new Set(), identities = new Set(), captures = new Set();
  let lines;
  for (const pair of pairs) {
    assert.equal(pair.length, 2, 'Expected A and B');
    pair.forEach(verify);
    const [a, b] = pair.map(r => r.replay);
    assert.equal(a.actor, b.actor, 'Different actors in A and B');
    assert.equal(a.identity, b.identity, 'Identity drift');
    assert.deepEqual(a.models, b.models, 'Changed source models');
    assert.notEqual(a.line, b.line, 'Repeated line');
    lines ??= [a.line, b.line];
    assert.deepEqual([a.line, b.line], lines, 'Inconsistent dialogue order');
    actors.add(a.actor);
    identities.add(a.identity);
    captures.add(a.glb).add(b.glb);
  }
  assert.ok(actors.size === 3 && identities.size === 3, 'Repeated identity');
  assert.equal(captures.size, 6, 'Repeated GLB');
  const takes = pairs.flat(), replays = takes.map(r => r.replay);
  const rows = takes.flatMap(r => r.portable.samples);
  function face(samples, method) {
    const stats = samples.map(row => row.normalMaps.parts['face/Face'][method]);
    return { valid: sum(stats, 'validPixels'), invalid: sum(stats, 'invalidPixels'),
      overOneDegree: sum(stats, 'overOneDegree'), maxDegrees: peak(stats, s => s.maxDegrees) };
  }
  return {
    revision: replays[0].revision, validator: replays[0].validator, lines,
    inputs: takes.map(({ replay: { actor, identity, line, glb }, portable: { samples } }) => ({
      actor, identity, line, glb, corners: sum(samples, 'corners'),
      stock: face(samples, 'stock'), assisted: face(samples, 'assisted'),
    })),
    controls: Object.fromEntries(['errors', 'warnings', 'infos', 'stored', 'displayed', 'repeated', 'edges', 'seals', 'blinks']
      .map(key => [key, sum(replays, key)])),
    storedWeightError: peak(replays, r => r.maxErrors.stored.weights),
    displayedWeightError: peak(replays, r => r.maxErrors.displayed.weights),
    holdWeightError: peak(replays, r => r.maxErrors.hold.weights),
    maxSealError: peak(replays, r => r.maxSealError),
    samples: rows.length, corners: sum(rows, 'corners'), maxMetres: peak(rows, r => r.maxMetres),
    maxNormalVector: peak(rows, r => r.maxNormalVector), maxWeight: peak(rows, r => r.maxWeight),
    stock: face(rows, 'stock'), assisted: face(rows, 'assisted'),
  };
}

function bytes(path) {
  const stat = statSync(path);
  assert.ok(stat.isFile() && stat.size < 2 * 1024 * 1024, 'Expected a small JSON report');
  return readFileSync(path);
}
const json = path => JSON.parse(bytes(path));
export function collect(folders, paths = []) {
  assert.ok(folders.length === 3 && [0, 12].includes(paths.length),
    'Expected three actor folders and optionally six pairs of reports');
  return totals(folders.map((folder, i) => {
    const identity = json(join(folder, 'identity', 'identity.json'));
    return ['a', 'b'].map((id, j) => {
      const project = join(folder, id, 'project'), take = json(join(project, 'performance.json'));
      const alignment = bytes(join(project, 'speech.json')), k = 4 * i + 2 * j;
      assert.equal(createHash('sha256').update(alignment).digest('hex'), take.alignmentSha256, 'Stale alignment');
      return { identity, take, speech: JSON.parse(alignment),
        replay: json(paths[k] ?? join(folder, id + '-replay.json')),
        portable: json(paths[k + 1] ?? join(folder, id + '-portable.json')) };
    });
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  try {
    const result = collect(args.slice(0, 3), args.slice(3));
    console.log(JSON.stringify(result, null, 2));
  } catch (e) {
    console.error('Cannot total portable reports. ' + e.message);
    process.exitCode = 1;
  }
}
