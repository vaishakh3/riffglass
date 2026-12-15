// Trusted exporters only. No selected script path, filename or source code
// is derived from a model response. See PROTOCOL.md for the replay contract.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { checkRevision, inspect } from '../portable/inspect.mjs';
import { extents } from '../portable/input.mjs';
import { decode, encode } from '../portable/movie.mjs';
import { camera, hash, revised, scene, sourceNames, tools, validate } from './asset.mjs';
import { bytes, clean, elapsed, here, read, save } from './records.mjs';

export function versions() {
  const command = (name, flag) => execFileSync(name, [flag], { encoding: 'utf8', timeout: 30_000 }).split('\n')[0];
  const pkg = name => JSON.parse(readFileSync(join(here, '../../../node_modules', name, 'package.json'))).version;
  const v = { blender: command('blender', '--version'), ffmpeg: command('ffmpeg', '-version'),
    ffprobe: command('ffprobe', '-version'), three: pkg('three'), validator: pkg('gltf-validator'),
    playwright: pkg('playwright') };
  assert.match(v.blender, /^Blender 4\.3\.2\b/);
  assert.equal(v.three, '0.187.0');
  assert.match(v.ffmpeg, /^ffmpeg version 7\./);
  assert.match(v.ffprobe, /^ffprobe version 7\./);
  return v;
}

const blender = ['blender', '--background', '--factory-startup', '--disable-autoexec', '-t', '1',
  '--python-exit-code', '1', '--python'];
const runners = {
  riffglass: [process.execPath, '--max-old-space-size=512', join(here, 'riffglass.mjs')],
  three: [process.execPath, '--max-old-space-size=512', join(here, 'synth.mjs'), '--literal'],
  blender: [...blender, join(here, 'synth.py'), '--', '--literal'],
};
function invoke(dir, [program, ...args], timeout = 90_000) {
  const result = spawnSync(program, args, {
    cwd: dir, timeout, maxBuffer: 8 * 1024 * 1024, killSignal: 'SIGKILL',
    env: { PATH: process.env.PATH, LANG: 'C.UTF-8', HOME: dir, TMPDIR: dir, LP_NUM_THREADS: '1', OMP_NUM_THREADS: '1',
      OPENBLAS_NUM_THREADS: '1', PYTHONDONTWRITEBYTECODE: '1', BLENDER_USER_CONFIG: join(dir, 'config') },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error('Worker exited ' + (result.signal || result.status) + ' ' +
    (result.stdout.toString() + result.stderr.toString()).slice(-900));
}

// A model never runs a script it wrote. Deliver a standalone source default
// with a one-literal diff. Pass only the validated scalar override to the
// original native JavaScript or Python function, as data. RG compiles only
// the original file with the canonical literal inserted by revised().
export function build(dir, tool, edit) {
  assert.ok(tools.includes(tool));
  const { source, override, patch } = revised(tool, edit);
  writeFileSync(join(dir, sourceNames[tool]), source, { flag: 'wx' });
  save(join(dir, 'override.json'), override);
  invoke(dir, runners[tool]);
  if (tool === 'riffglass') assert.equal(bytes(join(dir, 'main.rg')).toString(), source);
  return { bytes: Buffer.byteLength(source), sha256: hash(source), ...(patch && { patch }) };
}

// Supplemental to inspect(): require every unrelated part's complete
// oriented world faces to remain stable, ignoring vertex/index ordering.
// The parent and edited export must use the same tool for this comparison.
export async function signatures(glb) {
  const buffer = Uint8Array.from(glb).buffer;
  const { scene } = await new GLTFLoader().parseAsync(buffer, '');
  scene.updateMatrixWorld(true);
  const parts = {};
  scene.traverse(node => {
    if (!node.isMesh) return;
    const id = node.material.name, position = node.geometry.attributes.position, index = node.geometry.index;
    const faces = [];
    const point = i => new Vector3().fromBufferAttribute(position, index ? index.getX(i) : i)
      .applyMatrix4(node.matrixWorld).toArray().map(n => Math.round(n * 1e6)).join(',');
    for (let i = 0; i < (index?.count ?? position.count); i += 3) {
      const v = [point(i), point(i + 1), point(i + 2)];
      faces.push([0, 1, 2].map(j => [...v.slice(j), ...v.slice(0, j)].join('/')).sort()[0]);
    }
    assert.ok(!Object.hasOwn(parts, id));
    parts[id] = hash(faces.sort().join('\n'));
  });
  return parts;
}

export function delta(parent, current) {
  const { part, field } = validate(current.edit);
  assert.equal(parent.tool, current.tool);
  assert.deepEqual(Object.keys(parent.parts).sort(), Object.keys(current.parts).sort());
  for (const [id, previous] of Object.entries(parent.parts)) {
    assert.equal(current.parts[id] !== previous, id === part && field !== 'color', id + ' unexpected face change.');
  }
  if (field === 'color') checkRevision(parent, current);
  assert.notEqual(parent.framing.rgb, current.framing.rgb, 'Source images did not change.');
  assert.notEqual(parent.mp4.decoded, current.mp4.decoded, 'No decoded picture change.');
}

export async function deliver(root, viewer, item, parent) {
  const { name, tool, edit } = item;
  assert.ok(tools.includes(tool));
  assert.match(name, /^[a-z0-9-]+$/);
  const dir = join(root, name);
  mkdirSync(dir, { mode: 0o700 });
  const start = performance.now(), ms = {};
  const data = { name, tool, edit, ms, exported: false, verified: false, passed: false };
  let stage = 'build';
  try {
    data.source = build(dir, tool, edit);
    ms.build = elapsed(start);
    const rest = bytes(join(dir, 'model.glb')), turn = bytes(join(dir, 'turn.glb'));
    data.exported = true;
    stage = 'glb';
    let t = performance.now();
    const expected = scene(edit);
    data.rest = await inspect(rest, expected, false);
    data.turn = await inspect(turn, expected, true);
    assert.equal(data.rest.triangles, 324);
    assert.equal(data.rest.surface, data.turn.surface, 'Animated topology differs.');
    data.parts = await signatures(rest);
    assert.deepEqual(data.parts, await signatures(turn));
    ms.glb = elapsed(t);
    stage = 'viewer';
    t = performance.now();
    const { rgb, framing } = await viewer.render(turn, camera);
    data.framing = framing;
    ms.preview = elapsed(t);
    stage = 'encode';
    t = performance.now();
    encode(dir, rgb);
    ms.encode = elapsed(t);
    stage = 'decode';
    t = performance.now();
    data.mp4 = decode(dir, rgb);
    ms.decode = elapsed(t);
    if (parent) {
      stage = 'revision';
      delta(parent, data);
    }
    data.verified = true;
  } catch (error) {
    data.failure = { stage, reason: clean(error, [root]) };
  }
  ms.total = elapsed(start);
  return data;
}

// Only the fully checked bytes from this run enter the secondary importer.
// Batch this final check in one Blender worker after closing Chromium.
export function readback(root, trials) {
  const rows = trials.filter(t => t.verified);
  if (!rows.length) return;
  const cases = rows.map(row => {
    for (const [file, key] of [['model.glb', 'rest'], ['turn.glb', 'turn']]) {
      assert.equal(hash(bytes(join(root, row.name, file))), row[key].sha256);
    }
    const parts = Object.fromEntries(scene(row.edit).parts.map(p => [p.id, { bounds: extents(p), color: p.color }]));
    return { name: row.name, parts, triangles: row.rest.triangles };
  });
  save(join(root, 'cases.json'), cases);
  invoke(root, [...blender, join(here, '../portable/readback.py')], 240_000);
  const result = read(join(root, 'readback.json'));
  assert.equal(result.trials.length, rows.length);
  for (const [i, row] of rows.entries()) {
    const check = result.trials[i];
    assert.equal(row.name, check.name);
    row.readback = check;
    row.passed = Boolean(check.model.passed && check.turn.passed);
    if (!row.passed) row.failure = { stage: 'readback', reason: 'See Blender readback diagnostics.' };
  }
}
