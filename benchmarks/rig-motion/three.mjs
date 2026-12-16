// Read the native GLB in Three.js. The reference and correspondence code
// never see the loader's vertex tables, transforms or animation channels.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AnimationMixer, LoopOnce, REVISION, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { pngPixels } from '../../src/png-input.mjs';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.resolve('three')), 'utf8'));

// As in benchmarks/interchange.mjs, supply only the browser PNG decoder
// missing in Node. GLTFLoader handles the embedded images and geometry.
async function bitmap(blob) {
  const bytes = Buffer.from(await blob.arrayBuffer());
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  const data = pngPixels(bytes, width, height);
  assert.ok(data, 'Invalid embedded PNG');
  return { width, height, data };
}

function weights(mesh) {
  return Object.fromEntries(Object.entries(mesh.morphTargetDictionary ?? {}).map(([name, i]) =>
    [name, mesh.morphTargetInfluences[i]]));
}

export async function openThree(bytes, { name, period, triangles }) {
  globalThis.self ??= globalThis;
  globalThis.createImageBitmap ??= bitmap;
  const { scene, animations, parser } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  const selected = animations.filter(clip => clip.name === name);
  assert.equal(selected.length, 1, 'Expected one clip named ' + name);
  const [clip] = selected;
  const durationMs = clip.duration * 1000;
  assert.ok(Number.isFinite(period) && period > 0 && Math.abs(durationMs - period) <= 0.01,
    name + ' duration ' + durationMs + ' ms, expected ' + period);
  assert.equal(parser.json.skins?.length, 1, 'Expected one skin');

  const meshes = [];
  let corners = 0;
  scene.traverse(node => {
    if (!node.isMesh) return;
    assert.ok(node.isSkinnedMesh && node.skeleton?.bones.length, 'Expected a skinned mesh');
    const { index, attributes } = node.geometry;
    assert.ok(index && index.count > 0 && index.count % 3 === 0, 'Expected indexed triangles');
    assert.ok(attributes.skinWeight && attributes.skinIndex, 'Missing vertex skin data');
    meshes.push(node);
    corners += index.count;
  });
  assert.ok(meshes.length, 'Missing mesh');
  assert.equal(corners / 3, triangles, 'Three.js triangle count');
  const { skeleton } = meshes[0];
  assert.ok(meshes.every(mesh => mesh.skeleton === skeleton), 'Expected a shared skeleton');
  assert.ok(skeleton.boneInverses.every(m => m.elements.every(Number.isFinite)), 'Nonfinite inverse bind');

  function update() {
    scene.updateMatrixWorld(true);
    scene.traverse(node => {
      assert.ok(node.matrixWorld.elements.every(Number.isFinite), 'Nonfinite world transform on ' + node.name);
      if (node.morphTargetInfluences) assert.ok(node.morphTargetInfluences.every(Number.isFinite), 'Nonfinite morph');
    });
  }

  function read() {
    const xyz = new Float64Array(corners * 3);
    const point = new Vector3();
    let offset = 0;
    for (const mesh of meshes) {
      const { index } = mesh.geometry;
      for (let i = 0; i < index.count; i++) {
        mesh.getVertexPosition(index.getX(i), point).applyMatrix4(mesh.matrixWorld);
        if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) {
          throw new Error('Nonfinite position at corner ' + offset / 3);
        }
        point.toArray(xyz, offset);
        offset += 3;
      }
    }
    return xyz;
  }

  // Clear weights for bind only. An unkeyed shape retains its file default in playback.
  const defaults = meshes.map(mesh => mesh.morphTargetInfluences);
  for (const mesh of meshes) {
    if (mesh.morphTargetInfluences) mesh.morphTargetInfluences = mesh.morphTargetInfluences.map(() => 0);
  }
  update();
  const bind = read();
  meshes.forEach((mesh, i) => { mesh.morphTargetInfluences = defaults[i]; });
  const mixer = new AnimationMixer(scene);
  const action = mixer.clipAction(clip).setLoop(LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();

  function seek(timeMs) {
    assert.ok(Number.isFinite(timeMs) && timeMs >= 0, 'Invalid sample time');
    // setTime resets action times but a clamped endpoint leaves playback paused.
    action.paused = false;
    mixer.setTime(timeMs / 1000);
    update();
  }

  const morphTimeMs = Math.min(500, period);
  seek(morphTimeMs);
  const morphWeights = weights(meshes[0]);
  for (const mesh of meshes) assert.deepEqual(weights(mesh), morphWeights, 'Morph weights differ across primitives');
  const metadata = {
    version, revision: REVISION, action: action.getClip().name, durationMs,
    clips: animations.map(a => ({ name: a.name, durationMs: a.duration * 1000,
      tracks: a.tracks.map(track => ({ name: track.name, keys: track.times.length })) })),
    triangles, materials: meshes.map(mesh => mesh.material.name),
    skins: parser.json.skins.length, joints: skeleton.bones.map(bone => {
      let parent = bone.parent;
      while (parent && !skeleton.bones.includes(parent)) parent = parent.parent;
      return { name: bone.name, parent: parent?.name ?? null };
    }),
    morphTimeMs, morphWeights,
  };
  return { bind, metadata, pose(timeMs) { seek(timeMs); return read(); } };
}
