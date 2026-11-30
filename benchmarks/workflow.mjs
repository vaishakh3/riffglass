import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import validator from 'gltf-validator';
import { framePng } from '../src/artifacts.mjs';
import { build, capture } from '../src/jobs.mjs';
import { core, hash, loadProject } from '../src/project.mjs';

const template = new URL('../templates/rover-rally/', import.meta.url);
const profiles = ['Scout', 'ScoutGame', 'TimeTrial2D', 'TimeTrial3D'];
const products = [
  'assets/scout.glb', 'assets/scout.atlas.png', 'assets/scout.collision.json',
  'assets/scout-game.glb', 'assets/scout-game.atlas.png', 'assets/scout-game.collision.json',
  'play/rally-2d.html', 'play/rally-3d.html',
];

export async function withRoverProject(callback) {
  const directory = mkdtempSync(join(tmpdir(), 'riffglass-benchmark-'));
  try {
    for (const name of ['main.rg', 'kit.rg', 'riffglass.json', 'riffglass.lock.json']) {
      copyFileSync(fileURLToPath(new URL(name, template)), join(directory, name));
    }
    return await callback(directory, loadProject(directory));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function filmFixture() {
  return withRoverProject((_directory, project) => {
    capture(project, 'TimeTrial3D', 'takes/final.take');
    const plan = project.plan(project.target('CheckpointShot'));
    const timeline = core.timeline(plan.value);
    const frames = Number(core.ceil(core.mul(timeline.duration, plan.fps)));
    const samples = Array.from({ length: frames }, (_, index) => timeline.sample(core.frameTime(index, plan.fps)));
    return {
      game: samples[0].game,
      samples: samples.map(({ state, camera, eventAge }) => ({ state, camera, eventAge })),
      fps: core.show(plan.fps), eventFrame: samples.findIndex(frame => frame.state.z >= frame.game.course.gates[2]),
    };
  });
}

export function workflowEvidence() {
  return withRoverProject(check);

  async function check(directory, project) {
    const main = join(directory, 'main.rg');
    const source = readFileSync(main, 'utf8');
    const edited = source.replace('wheelRadius: Length = control(0.29m,', 'wheelRadius: Length = control(0.39m,');
    assert.notEqual(source, edited);
    const { object } = capture(project, 'TimeTrial3D', 'takes/final.take');
    const immutable = hash(readFileSync(join(directory, object)));
    const edit = project.plan(project.target('CheckpointShot'));
    const timeline = core.timeline(edit.value);
    const count = Number(core.ceil(core.mul(timeline.duration, edit.fps)));

    function digestFrame(index) {
      return hash(framePng(timeline.sample(core.frameTime(index, edit.fps)), 320, 180));
    }
    const order = Array.from({ length: count }, (_, index) => index);
    const sequential = order.map(digestFrame);
    // A permutation of all 90 frame IDs, independent of runtime scheduling.
    const shuffled = order.map(index => (index * 37 + 11) % count);
    assert.equal(new Set(shuffled).size, count);
    assert.ok(shuffled.every(index => digestFrame(index) === sequential[index]));
    const cut = order.find(index => timeline.sample(core.frameTime(index, edit.fps)).state.z >= 9000);
    assert.deepEqual([count, cut], [90, 30]);

    function buildRevision(next) {
      const start = performance.now();
      writeFileSync(main, next);
      const revision = loadProject(directory);
      for (const name of profiles) build(revision, revision.target(name));
      const trailer = core.timeline(revision.plan(revision.target('Trailer')).value);
      const authored = framePng(trailer.sample(core.decimal('4')), 320, 180);
      const milliseconds = performance.now() - start;
      return {
        milliseconds,
        hashes: [...products.map(file => hash(readFileSync(join(directory, 'build', file)))), hash(authored)],
      };
    }
    buildRevision(source);
    buildRevision(edited);
    let prior = buildRevision(source);
    const revisionMs = [];
    for (let index = 0; index < 12; index++) {
      const next = buildRevision(index % 2 === 0 ? edited : source);
      assert.ok(next.hashes.every((digest, index) => digest !== prior.hashes[index]));
      revisionMs.push(next.milliseconds);
      prior = next;
    }
    assert.equal(hash(readFileSync(join(directory, object))), immutable);
    assert.equal(hash(readFileSync(join(directory, 'takes/final.take'))), immutable);
    const reopened = loadProject(directory);
    const originalShot = core.timeline(reopened.plan(reopened.target('CheckpointShot')).value);
    assert.equal(hash(framePng(originalShot.sample(core.frameTime(30, edit.fps)), 320, 180)), sequential[30]);

    build(reopened, reopened.target('Gate'));
    const assets = [];
    for (const uri of ['scout.glb', 'scout-game.glb', 'arch.glb']) {
      const report = await validator.validateBytes(readFileSync(join(directory, 'build/assets', uri)), { uri });
      const { numErrors: errors, numWarnings: warnings } = report.issues;
      assert.equal(errors, 0, `${uri} failed Khronos glTF validation`);
      assert.equal(warnings, 0, `${uri} raised a glTF validation warning`);
      assets.push({ uri, errors, warnings, triangles: report.info.totalTriangleCount });
    }
    return {
      checkpoint: { frames: count, eventFrame: cut, identicalShuffledFrames: count, frame30SHA256: sequential[30] },
      edit: { productsChanged: [...products, 'Authored trailer frame at 4s'], immutableTakeSHA256: immutable, revisionMs },
      gltf: { validator: validator.version(), assets },
    };
  }
}
