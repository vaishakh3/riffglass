import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../../', import.meta.url));
export const json = value => JSON.stringify(value, null, 2) + '\n';
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const versions = { platform: 'linux', arch: 'x64', node: '24.22.3',
  three: '0.187.0', validator: '2.0.0-dev.3.10', blender: '4.3.2' };
export const readers = ['three', 'blender', 'meshFile', 'blenderMeshFile'];

function chain(parent, ...names) {
  return names.map((name, i) => ({ name, parent: i ? names[i - 1] : parent }));
}

function target(name, file, triangles, rig, durations, shapes = []) {
  const clips = Object.entries(durations).map(([name, period]) => {
    const times = Array.from({ length: period / 20 }, (_, index) => index * 20);
    times.push(period - 1, period);
    return { name, period, triangles, times };
  });
  return { name, file, triangles, joints: rig.length, rig, clips, shapes };
}

export const probe = target('Probe', 'probe.glb', 24, chain(null, 'base', 'bend'), { probe: 1000 }, ['open']);
export const study = [
  target('Hero', 'models/hero.glb', 11296, [
    ...chain(null, 'body', 'mouth', 'lobe'),
    ...chain('body', 'port', 'port-mid', 'port-outer', 'port-tip', 'port-end'),
    ...chain('body', 'starboard', 'starboard-mid', 'starboard-outer', 'starboard-tip', 'starboard-end'),
    ...chain('body', 'rudder', 'tail', 'whip', 'end'),
  ], { cruise: 2400, glide: 4800 }),
  target('Grass', 'models/grass.glb', 1872, chain(null, 'root', 'stem', 'blade', 'tip'), { sway: 4800 }),
  target('Chime', 'chime.glb', 72, chain(null, 'root', 'hinge'), { ring: 1000 }, ['open']),
];

export function totals(targets) {
  const clips = targets.flatMap(target => target.clips);
  return { readings: readers.length * clips.length,
    timesPerReader: clips.reduce((sum, clip) => sum + clip.times.length, 0),
    cornersPerReader: clips.reduce((sum, clip) => sum + clip.times.length * clip.triangles * 3, 0) };
}

function files(directory, path) {
  const entry = lstatSync(join(directory, path));
  if (entry.isDirectory()) return readdirSync(join(directory, path)).flatMap(name => files(directory, path + '/' + name));
  assert.ok(entry.isFile(), 'Expected regular file at ' + path);
  return [path];
}

export const checksums = entries => Object.keys(entries).sort().map(name => entries[name] + '  ' + name + '\n').join('');

// No Git checkout or machine-specific paths are needed to verify the two archives.
export function freeze(revision) {
  assert.match(revision, /^[0-9a-f]{40}$/, 'Supply the full runner commit');
  const engine = '69ada11f806077c595daa371aff328e7c5d594eb';
  const paths = ['src', 'package.json', 'package-lock.json', 'templates/asset', 'docs/examples/pelagic',
    'benchmarks/interchange-chime.rg'];
  const digest = paths => Object.fromEntries(paths.flatMap(path => files(root, path)).sort()
    .map(path => [path, sha256(readFileSync(join(root, path)))]));
  const inputs = digest(paths);
  assert.equal(sha256(checksums(inputs)), '9845be160ad2a3ef2ec0faf0f6bed4aadd7ce0bb4cd9b1f7a814914ad1bdb3aa',
    'Use the archived engine and inputs from ' + engine);
  const tests = readdirSync(join(root, 'test')).filter(file => /^rig-motion.*\.test\.mjs$/.test(file));
  const runner = digest(['benchmarks/rig-motion', ...tests.map(file => 'test/' + file)]);
  for (const name of ['PROTOCOL.md', 'probe.rg', 'run.mjs', 'plan.mjs', 'riffglass.mjs', 'scores.mjs',
    'metadata.mjs', 'three.mjs', 'blender.mjs', 'blender.py', 'blender-smoke.py']) assert.ok(runner['benchmarks/rig-motion/' + name], 'Missing ' + name);
  for (const name of ['run', 'scores', 'three', 'metadata']) assert.ok(tests.includes('rig-motion-' + name + '.test.mjs'),
    'Missing tests for ' + name);
  const expected = totals(study);
  assert.deepEqual(expected, { readings: 16, timesPerReader: 658, cornersPerReader: 13705536 });
  return json({ format: 'riffglass.rig-motion/1', engine, revision, versions, inputs, runner, readers, study, expected });
}
