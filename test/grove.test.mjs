import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { groveFixture, checkGrove } from '../benchmarks/grove.mjs';
import { plant, matrixInputs } from '../benchmarks/grove-page.mjs';
import { createGraphics } from '../src/graphics.mjs';
import { createStageRenderer } from '../src/stage-gl.mjs';

test('typed grove shares one mesh and sends the same rigid transforms to all Three.js strategies', () => {
  const input = groveFixture();
  const { samples, meshes: [mesh], grove } = input;
  const graphics = createGraphics();
  const props = grove.props.map(p => ({ ...p, mesh }));
  const { vertices, indices, stride } = graphics.drawBuffers(graphics.unlitMesh(mesh), false);
  assert.equal(grove.props.length, 4096);
  assert.equal(grove.triangles, indices.length / 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(vertices, stride), 3, 0));
  const buffer = new Float32Array(6 * props.length);
  graphics.stageInstances(props, buffer);
  const poses = new Set(props.map((_, i) => buffer.subarray(i * 6, i * 6 + 6).join()));
  assert.equal(poses.size, 4096);
  const aspect = 16 / 9;
  for (const three of ['chunks', 'single']) {
    const scene = new THREE.Scene();
    plant(scene, geometry, new THREE.MeshBasicMaterial(), { ...grove, three });
    assert.equal(scene.children.length, three === 'chunks' ? 64 : 1);
    const actual = new Set();
    const matrix = new THREE.Matrix4();
    for (const trees of scene.children) for (let i = 0; i < trees.count; i++) {
      trees.getMatrixAt(i, matrix);
      actual.add([12, 13, 14, 0, 8, 5].map(index => matrix.elements[index]).join());
    }
    assert.deepEqual(actual, poses);
    const checks = [0, 14, 24, 28, 29].map(index => {
      const { view } = samples[index];
      const camera = new THREE.PerspectiveCamera(view.size, aspect, 0.05, 50000);
      camera.position.set(...view.eye);
      camera.lookAt(...view.target);
      camera.updateMatrixWorld();
      const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const chunks = scene.children.filter(block => frustum.intersectsObject(block));
      const submitted = chunks.reduce((sum, block) => sum + block.count, 0);
      const visible = props.filter(graphics.frustum(view, aspect)).length;
      const stats = (calls, count) => ({ calls, triangles: count * grove.triangles, submitted: count, instances: props.length });
      return { index, painted: [visible, visible], meanAbsoluteChannelError: 0, riffglass: stats(Number(visible > 0), visible), three: stats(chunks.length, submitted) };
    });
    checkGrove({ ...input, grove: { ...grove, three } }, checks);
    assert.equal(checks[0].riffglass.submitted, props.length);
    assert.ok(checks[2].riffglass.submitted < 100);
    if (three === 'chunks') assert.ok(checks[2].three.submitted < props.length / 2);
    const bad = structuredClone(checks);
    bad[2].painted = [0, 0];
    assert.throws(() => checkGrove(input, bad), /Unexpected blank/);
    bad[2].painted = checks[2].painted;
    bad[2].meanAbsoluteChannelError = 0.11;
    assert.throws(() => checkGrove(input, bad), /pixel mismatch/);
    assert.throws(() => checkGrove(input, checks.filter(c => c.index !== 28)));
  }

  let vertex;
  const gl = new Proxy({ getProgramParameter: () => true, getUniformLocation: () => ({}),
    shaderSource(_, code) { if (code.includes('in vec3 origin;')) vertex = code; },
  }, { get(target, key) { return target[key] ?? (() => ({})); } });
  createStageRenderer({ width: 640, height: 360, getContext: () => gl }, graphics).render({ ...samples[0], objects: props });
  const adapted = matrixInputs(vertex);
  assert.match(adapted, /layout\(location=3\) in mat4 instanceMatrix;/);
  assert.doesNotMatch(adapted, /layout\(location=[456]\)/);
  assert.throws(() => matrixInputs('bad shader'), /Unexpected/);
});

test('grove rejects counts outside the language or benchmark limits and unknown controls', () => {
  for (const count of [999, 4097, 1500.5]) assert.throws(() => groveFixture(count), /instances/);
  assert.throws(() => groveFixture(4096, 'no-cull'), /three/);
});
