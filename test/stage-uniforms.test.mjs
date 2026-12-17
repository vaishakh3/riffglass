import assert from 'node:assert/strict';
import test from 'node:test';
import { createGraphics } from '../src/graphics.mjs';
import { createStageRenderer } from '../src/stage-gl.mjs';

// Record the uniforms seen at each draw without compiling shaders or
// pretending the command count measures driver time. One slot is inactive.
function recorder(graphics) {
  let active;
  const writes = [], draws = [];
  const gl = new Proxy({
    createProgram: () => ({}),
    useProgram(program) { active = program; },
    getProgramParameter: () => true,
    getUniformLocation: (program, name) => name === 'skinGlow' ? null : { program, name },
    drawElementsInstanced() { draws.push(structuredClone(active)); },
  }, {
    get(target, key) {
      if (key in target) return target[key];
      if (key.startsWith('uniform')) return (location, ...values) => {
        if (!location) return;
        assert.equal(location.program, active);
        writes.push(location.name);
        active[location.name] = key.endsWith('v') ? [...values[0]] : values;
      };
      if (key.startsWith('create')) return () => ({});
      return () => {};
    },
  });
  const canvas = { width: 640, height: 360, getContext: () => gl };
  const stage = createStageRenderer(canvas, graphics);
  return (scene, width) => {
    writes.length = draws.length = 0;
    canvas.width = width;
    stage.render(scene);
    return { draws: draws.slice(), writes: writes.slice() };
  };
}

test('WebGL reuses camera, lighting and material uniforms per program and follows in-place edits', () => {
  const graphics = createGraphics(undefined, new Float32Array(512));
  const view = { mode: 'perspective', size: 45, eye: [0, 0, 4], target: [0, 0, 0], shift: [0, 0] };
  const light = { toSun: [0, 1, 0], sun: '#fff2e2', sunStrength: 1.65, sky: '#cbeefe', ground: '#577d91', skyStrength: 0.45 };
  const actor = color => ({
    position: [0, 0, 0], scale: 1, yaw: 0,
    morph: { amounts: [['lift', 0]], rest: [{
      kind: 'solid', center: [0, 0, 0], size: [1, 1, 0.01], color, material: { metallic: 0, roughness: 0.5, emissive: '#000000' },
      polygons: [[[0, 0, 0], [1, 0, 0], [0, 1, 0]]], normals: [[[0, 0, 1], [0, 0, 1], [0, 0, 1]]],
      shapes: [{ name: 'lift', moves: [[[0, 0, 0], [0, 0, 0], [0, 0, 1]]] }],
    }] },
  });
  const scene = { kind: 'scene3d', view, light, objects: [actor('#ff9933')], background: '#ffffff' };
  const warm = recorder(graphics);
  function compare(width = 640, count = scene.objects.length) {
    const { draws, writes } = warm(scene, width);
    assert.equal(draws.length, count);
    assert.deepEqual(draws, recorder(graphics)(scene, width).draws);
    return writes;
  }
  const initial = compare();
  scene.objects[0].morph.amounts[0][1] = 0.75;
  const repeat = compare();
  assert.ok(initial.includes('eye') && initial.includes('skinColor'));
  assert.deepEqual(repeat, []);
  view.eye[0] = 1;
  view.shift[1] = -0.125;
  light.toSun.splice(0, 3, 0.6, 0.8, 0);
  light.skyStrength = 0.3;
  light.sun = '#ffaaff';
  compare(480);
  view.mode = 'orthographic';
  compare();
  view.mode = 'perspective';
  view.roll = 23;
  compare();
  const other = actor('#6644ff');
  scene.objects.push(other);
  compare();
  compare();
  light.fog = { color: '#113377', start: 2, end: 8, space: 'display' };
  compare();
  light.fog.color = '#4477aa';
  light.fog.end = 10;
  light.exposure = 0.66;
  compare();
  // The transparent pass alternates zero opacity for depth with the
  // actual material for color. Both writes must update the same slot.
  const pane = actor('#00cc77');
  pane.morph.rest[0].opacity = 0.6;
  scene.objects = [pane, { ...pane, position: [0, 0, 0.5] }];
  compare(640, 4);
  const { draws } = warm(scene, 640);
  assert.deepEqual(draws.map(draw => draw.opacity[0]), [0, 0.6, 0, 0.6]);
});
