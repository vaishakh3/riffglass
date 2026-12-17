import assert from 'node:assert/strict';
import test from 'node:test';
import { createGraphics } from '../src/graphics.mjs';
import { createStageRenderer } from '../src/stage-gl.mjs';

// Capture effective bindings at clears, uploads and draws. Handles start at
// the same value per renderer so a cached and an uncached run can be compared.
function record(exclusiveContext, graphics = createGraphics()) {
  let next = 0, unit = 0;
  const state = { textures: [] }, calls = [], commands = [];
  const gl = new Proxy({
    TEXTURE0: 33984, getExtension: () => true, getParameter: () => 4, getProgramParameter: () => true,
    getUniformLocation: (program, name) => ({ program, name }),
  }, {
    get(target, key) {
      if (key in target) return target[key];
      if (/^TEXTURE\d+$/.test(key)) return target.TEXTURE0 + Number(key.slice(7));
      if (/^[A-Z_0-9]+$/.test(key)) return key;
      if (key.startsWith('create')) return () => ++next;
      return (...args) => {
        calls.push(key);
        const [a, b] = args;
        if (key.startsWith('uniform') && a?.program) assert.equal(state.program, a.program);
        if (key === 'activeTexture') unit = a - target.TEXTURE0;
        if (key === 'bindTexture') state.textures[unit] = b;
        if (key === 'bindVertexArray') state.vao = a;
        if (key === 'useProgram') state.program = a;
        if (key === 'bindFramebuffer') state[a] = b;
        if (key === 'viewport' || key === 'clearColor') state[key] = args;
        if (key === 'texSubImage2D') commands.push([key, unit, state.textures[unit], ...args.slice(2, 6)]);
        if (key === 'bufferSubData') commands.push([key, b, args[2].slice(args[3], args[3] + args[4])]);
        if (key === 'vertexAttribPointer') commands.push([key, ...args]);
        if (key === 'clear') commands.push([key, a, state.FRAMEBUFFER, state.clearColor]);
        if (key === 'drawArrays' || key === 'drawElementsInstanced') {
          commands.push([key, ...args, structuredClone(state)]);
        }
      };
    },
  });
  const canvas = { width: 640, height: 360, getContext: () => gl };
  const stage = createStageRenderer(canvas, graphics, { exclusiveContext });
  return {
    gl,
    run(scene, width) {
      if (width) canvas.width = width;
      calls.length = commands.length = 0;
      stage.render(scene);
      return { calls: calls.slice(), commands: commands.slice(), stats: stage.stats() };
    },
  };
}

const view = { mode: 'perspective', size: 45, eye: [0, 0, 4], target: [0, 0, 0] };
const light = { toSun: [0.36, 0.8, -0.48], sun: '#fff2e2', sunStrength: 1.65, sky: '#cbeefe', ground: '#577d91', skyStrength: 0.45 };
const image = id => ({ id, width: 1, height: 1, rgba: '/////w==' });
function actor(id, props = {}) {
  return {
    position: [0, 0, 0], scale: 1, yaw: 0,
    morph: { amounts: [['lift', 0]], rest: [{
      kind: 'solid', center: [0, 0, 0], size: [1, 1, 0.01], color: '#ff9933',
      material: { metallic: 0, roughness: 0.5, emissive: '#000000' },
      texture: image(id), uvs: [[[0, 0], [1, 0], [0, 1]]],
      polygons: [[[0, 0, 0], [1, 0, 0], [0, 1, 0]]], normals: [[[0, 0, 1], [0, 0, 1], [0, 0, 1]]],
      shapes: [{ name: 'lift', moves: [[[0, 0, 0], [0, 0, 0], [0, 0, 1]]] }], ...props,
    }] },
  };
}

test('private WebGL stage reuses direct bindings, shared stage restores them between renders', () => {
  const player = record(true), shared = record();
  const hero = actor('hero');
  const scene = { kind: 'scene3d', view, light, objects: [hero], background: '#ffffff' };
  const compare = (next = scene, width) => {
    const fast = player.run(next, width), expected = shared.run(next, width);
    assert.deepEqual(fast.commands, expected.commands);
    assert.deepEqual(fast.stats, expected.stats);
    return fast.calls;
  };
  compare();
  const { gl } = shared;
  gl.useProgram(-1);
  gl.bindVertexArray(-1);
  gl.bindFramebuffer(gl.FRAMEBUFFER, -1);
  gl.clearColor(0, 0, 0, 0);
  gl.viewport(0, 0, 80, 60);
  gl.activeTexture(gl.TEXTURE16);
  gl.bindTexture(gl.TEXTURE_2D, -1);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, -1);
  hero.morph.amounts[0][1] = 0.75;
  const warm = compare();
  assert.deepEqual(warm, ['activeTexture', 'texSubImage2D', 'activeTexture', 'clear', 'drawElementsInstanced']);
  compare({ ...scene, background: '#332211' }, 480);
  compare({ ...scene, light: undefined });
  compare({ ...scene, objects: [hero, actor('edge', { normalMap: image('normal'), normalScale: 1 })] });
  compare({ ...scene, objects: [{ ...hero, spin: [0, 0, 0, 1] }] });
  for (const effect of [{ shadows: 0.6 }, { bloom: { threshold: 0.4, strength: 0.1 } }]) {
    const pass = { ...scene, light: { ...light, ...effect } };
    compare(pass);
    compare(pass);
    compare();
  }
  compare({ ...scene, objects: [] });
  compare({ ...scene, objects: [actor('pane', { opacity: 0.5 }), hero] });
  const plain = { mesh: [{ ...hero.morph.rest[0], texture: undefined, shapes: undefined }], scale: 1, yaw: 0, position: [0, 0, 0] };
  compare({ ...scene, objects: [plain] });
  compare({ ...scene, objects: [plain, hero] });
  compare();
  for (let i = 0; i < 70; i++) compare({ ...scene, objects: [actor('mesh' + i)] });
  compare();
});

test('dense WebGL stages preserve uploads, draw order and changes in instance layout', () => {
  const scalar = createGraphics(), frustum = scalar.frustum;
  scalar.frustum = (...args) => {
    const include = frustum(...args);
    return object => include(object);
  };
  const fast = record(true), control = record(true, scalar);
  const mesh = [{ kind: 'box', center: [0, 0, 0], size: [0.5, 0.5, 0.5], color: '#77cc99' }];
  const objects = Array.from({ length: 321 }, (_, i) => ({
    position: [i % 12 * 0.2, 0, (i % 7) - 6], yaw: i * 7, scale: 1, mesh,
  }));
  const scene = { kind: 'scene3d', view, objects, background: '#ffffff' };
  const check = (next = scene) => {
    const result = fast.run(next);
    assert.deepEqual(result, control.run(next));
    return result.stats;
  };
  assert.equal(check().visibleInstances, objects.length);
  assert.equal(check().uploads, 0);
  objects[300].position[0] = 100;
  assert.equal(check().culled, 1);
  objects[299].yaw += 4;
  assert.equal(check().uploads, 1);
  objects[298].spin = [0.6, 0, 0, 0.8];
  check();
  delete objects[298].spin;
  check();
  const glass = [{ ...mesh[0], opacity: 0.5 }];
  for (const o of objects) {
    o.mesh = glass;
    o.position[0] = 100;
  }
  for (const i of [0, 1, 20, 320]) objects[i].position[0] = 0;
  assert.equal(check().visibleInstances, 4);
  objects.reverse();
  check();
  objects[10].mesh = mesh;
  objects[10].position[0] = 0;
  check();
  check({ ...scene, light: { ...light, shadows: 0.5 } });
  check({ ...scene, view: { ...view, target: [0, 0, 10] } });
  check();
});
