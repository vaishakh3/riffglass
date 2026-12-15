import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { openProject } from 'riffglass';
import { estimateRender, prepareRender } from '../src/jobs.mjs';
import { hash, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'glb-cli-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), `const origin = point3(0m, 0m, 0m)
const view = perspective(point3(0m, 0m, 3m), origin, 45deg)
const rotor = object3d("blade", box(0.24m, 0.02m, 0.01m), origin).tumbling(0deg, 270deg)
const shot = sceneShot(scene3d([rotor], view, "#789abc"), 250ms)
video Reel { sequence [shot.shot("spin")] }
export Reel to "turn.mp4" at 24fps
`);
  function run(args, error) {
    const result = spawnSync(process.execPath, [cli, ...args, '--json'], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, !error ? 0 : error === 'RG000' ? 2 : 1, result.stderr + result.stdout);
    const value = JSON.parse(error ? result.stderr : result.stdout);
    if (error) assert.equal(value.code, error);
    return value;
  }
  return { root, run };
}

test('animated GLB CLI preflight charges the evaluated poses and writes the SDK bytes beside the default clip', t => {
  const { root, run } = fixture(t);
  const args = ['render', 'Reel', '--glb', '--size', '320x180'];
  const dense = [...args, '--glb-subdivisions', '4', '--shot', 'spin'];
  const plan = run([...dense, '--check', '--budget', 'frames=6,subframes=21,samplePixels=0']);
  assert.equal(plan.scene.animation.subdivisions, 4);
  assert.equal(plan.limits.subframes, plan.usage.subframes);
  assert.deepEqual(plan.usage, { frames: 6, durationMs: 250, framePixels: 0, subframes: 21,
    samplePixels: 0, primaryRays: 0, causticPhotons: 0, audioFrames: 0 });
  assert.match(run([...dense, '--budget', 'subframes=20'], 'RG442').message, /subframes 21 > 20/);
  assert.equal(existsSync(join(root, 'build')), false);

  const film = openProject(root).film('Reel');
  const normal = run(args);
  assert.equal(normal.sha256, hash(film.animationGlb()));
  assert.deepEqual(run([...args, '--glb-subdivisions=1']), normal);
  const saved = run(dense);
  assert.deepEqual(saved.scene, plan.scene);
  assert.notEqual(normal.output, saved.output);
  assert.notEqual(normal.manifest, saved.manifest);
  assert.equal(hash(readFileSync(join(root, normal.output))), normal.sha256);
  const manifest = JSON.parse(readFileSync(join(root, saved.manifest)));
  assert.deepEqual(manifest.asset.animation, plan.scene.animation);
  const bytes = readFileSync(join(root, saved.output));
  assert.deepEqual(bytes, film.animationGlb({ subdivisions: 4, width: 320, height: 180 }));
  const doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
  for (const sampler of doc.animations[0].samplers) {
    assert.equal(doc.accessors[sampler.input].count, plan.usage.subframes + 1, 'hold reuses final sample');
  }
});

test('CLI rejects out-of-scope GLB sampling before writing files', t => {
  const { root, run } = fixture(t);
  const flag = '--glb-subdivisions';
  for (const values of [['0'], ['9'], ['2.5'], ['2', flag, '3']]) run(['render', 'Reel', '--glb', flag, ...values], 'RG000');
  run(['build', flag, '2'], 'RG000');
  run(['render', 'Reel', flag, '2'], 'RG405');
  run(['render', 'Reel', '--glb', flag, '2', '--frame', '0'], 'RG405');
  assert.equal(existsSync(join(root, 'build')), false);
});

test('the stricter project or request budget applies to animated ranges, including default sampling', t => {
  const { root } = fixture(t);
  const file = join(root, 'riffglass.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file)), renderBudget: { subframes: 5 } }));
  const project = loadProject(root), item = project.target('Reel');
  const plan = options => estimateRender(prepareRender(project, item, { glb: true, ...options }));
  const over = { code: 'RG442' };
  assert.throws(() => plan({ budget: { subframes: 6 } }), over);
  assert.throws(() => plan({ glbSubdivisions: 1 }), over);
  assert.throws(() => plan({ glbSubdivisions: 2, range: '2:5', budget: { subframes: 4 } }), over);
  const original = plan({ range: '1:5' });
  assert.deepEqual(plan({ glbSubdivisions: 1, range: '1:5' }), original);
  assert.equal(original.usage.subframes, 4);
  assert.equal(plan({ glbSubdivisions: 2, range: '2:5' }).usage.subframes, 5);
  assert.equal(plan({ glbSubdivisions: 8, range: '2:3' }).usage.subframes, 1);
  assert.equal(plan({ frame: 2 }).usage.subframes, 0);
  for (const invalid of [{ temporal: 2 }, { exr: true }, { renderer: 'webgpu' }, { glb: false }, { frame: 1 },
    { glbSubdivisions: 0 }, { glbSubdivisions: null }, { glbSubdivisions: 9 }, { glbSubdivisions: '2' }]) {
    assert.throws(() => plan({ glbSubdivisions: 2, ...invalid }), { code: 'RG405' });
  }
  assert.equal(existsSync(join(root, 'build')), false);
});
