import assert from 'node:assert/strict';
import { copyFileSync, cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { meshBuffers } from '../../src/artifacts.mjs';
import { build } from '../../src/jobs.mjs';
import { core, loadProject, version } from '../../src/project.mjs';
import { createShapeMotion } from '../../src/shape-motion.mjs';
import { initializeProject } from '../../src/templates.mjs';
import { root } from './plan.mjs';

// Use the evaluator's loopClip implementation on the sampled copy only.
// The original mesh, including all of its playback settings, goes to build.
const { loopClip } = createShapeMotion({ fault(code, message) { throw Error(code + ' ' + message); } });

export function buildSource(directory, expected) {
  if (expected.name === 'Probe' || expected.name === 'Chime') {
    initializeProject(directory, 'asset');
    const file = expected.name === 'Probe' ? 'rig-motion/probe.rg' : 'interchange-chime.rg';
    copyFileSync(join(root, 'benchmarks', file), join(directory, 'main.rg'));
  } else {
    cpSync(join(root, 'docs/examples/pelagic'), directory, { recursive: true, force: false, errorOnExist: true });
  }
  const project = loadProject(directory);
  const item = project.target(expected.name);
  assert.equal(item.type, 'Mesh');
  assert.equal(item.path, expected.file);
  // Capture the same evaluated Mesh that goes into this one default export.
  const plan = project.plan(item);
  const artifact = build({ ...project, plan: () => plan }, item);
  assert.equal(artifact.cached, false);
  const input = join(directory, artifact.output);
  return { mesh: plan.value, input, artifact, bytes: readFileSync(input) };
}

export function readMesh(directory, bytes) {
  initializeProject(directory, 'asset');
  writeFileSync(join(directory, 'input.glb'), bytes, { flag: 'wx' });
  writeFileSync(join(directory, 'main.rg'), 'input Echo: Mesh = meshFile("input.glb")\nexport Echo to "echo.glb"\n');
  const project = loadProject(directory);
  return project.plan(project.target('Echo')).value;
}

// Keep the index order, including duplicate corners. meshBuffers retains the
// float32 positions separately from any packed output grid.
function corners({ positions, groups }) {
  const pose = new Float64Array(groups.reduce((n, group) => n + group.indices.length * 3, 0));
  let offset = 0;
  for (const { indices } of groups) {
    for (const index of indices) {
      pose[offset++] = positions[3 * index];
      pose[offset++] = positions[3 * index + 1];
      pose[offset++] = positions[3 * index + 2];
    }
  }
  return pose;
}

export function openRiffglass(mesh, clip) {
  const { skin, shapeClips = [] } = mesh[0];
  assert.ok(skin && mesh.every(part => part.skin === skin), 'Expected a single shared skin');
  assert.equal(skin.clips.filter(c => c.name === clip.name).length, 1, 'Missing or duplicate joint clip ' + clip.name);
  const data = meshBuffers(mesh, { posed: true });
  const bind = corners(data);
  const metadata = { version, skins: 1, triangles: bind.length / 9, materialSlots: data.groups.length,
    joints: skin.joints.map(joint => ({ name: joint.name, parent: joint.parent ?? null })),
    shapes: [...new Set(mesh.flatMap(part => part.shapes?.map(shape => shape.name) ?? []))],
    clips: skin.clips.map(c => ({ name: c.name, durationMs: c.duration * 1000, loop: c.loop,
      ...(c.keys ? { keys: c.keys.length } : { tracks: c.tracks.length }) })),
    shapeClips: shapeClips.map(c => ({ name: c.name, loop: c.loop,
      tracks: c.tracks.map(track => ({ shape: track.shape, keys: track.keys.length, easing: track.easing })) })),
    action: clip.name, morphWeights: {} };
  const node = { mesh: loopClip(mesh, clip.name, false), id: 'subject',
    pose: { position: [0, 0, 0], yaw: 0, scale: 1 }, play: { clip: clip.name, from: core.zero } };
  const scene = { kind: 'scene3d', nodes: [node],
    view: { mode: 'perspective', eye: [0, 1, -7], target: [0, 0, 0], size: 40 } };
  function pose(timeMs) {
    const time = core.fraction(BigInt(timeMs), 1000n);
    const [object] = core.sampleScene(scene, time).objects;
    assert.equal(object.actor.clip.name, clip.name);
    assert.equal(object.actor.clip.loop, false);
    if (timeMs === 500) metadata.morphWeights = Object.fromEntries(object.shaped?.amounts ?? []);
    const current = meshBuffers(object.mesh, { posed: true });
    assert.ok(current.groups.length === data.groups.length && current.groups.every((group, index) =>
      group.key === data.groups[index].key && group.indices.length === data.groups[index].indices.length),
    'Indexed group order changed at ' + timeMs + ' ms');
    return corners(current);
  }
  return { bind, metadata, pose };
}
