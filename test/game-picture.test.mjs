import assert from 'node:assert/strict';
import test from 'node:test';
import { createGamePictureKey } from '../src/authored-player.mjs';

test('redraw compares immutable texture and mesh references without inspecting geometry or image bytes', () => {
  const key = createGamePictureKey();
  const large = () => ({ get pixels() { assert.fail('inspected a large asset'); } });
  const texture = large(), mesh = large();
  const scene = {
    view: { eye: [0, 4, 1], roll: 0 },
    background: '#112233',
    light: { image: { texture, strength: 1, shown: true }, skyStrength: 0.1 },
    objects: [{ mesh, position: [0, 1, 0], yaw: 0, scale: 1, drift: 1.2 }],
  };
  const original = key(scene);
  assert.equal(original, key({ ...scene, light: { ...scene.light, image: { ...scene.light.image } }, objects: [{ ...scene.objects[0] }] }));
  for (const image of [{ texture: large() }, { strength: 0.5 }, { shown: false }, { blur: 0.1 }]) {
    assert.notEqual(original, key({ ...scene, light: { ...scene.light, image: { ...scene.light.image, ...image } } }));
  }
  for (const patch of [{ mesh: large() }, { position: [0, 2, 0] }, { yaw: 1 }, { scale: 2 }, { drift: 1.21 }]) {
    assert.notEqual(original, key({ ...scene, objects: [{ ...scene.objects[0], ...patch }] }));
  }
  for (const change of [{ view: { ...scene.view, roll: 1 } }, { background: '#ffffff' }, { light: { ...scene.light, skyStrength: 0.2 } }]) {
    assert.notEqual(original, key({ ...scene, ...change }));
  }
  const tilted = spin => key({ ...scene, objects: [{ ...scene.objects[0], instance: { mesh, spin },
    get mesh() { assert.fail('baked a tilted mesh'); } }] });
  assert.equal(tilted([0, 1, 0, 0]), tilted([0, 1, 0, 0]));
  assert.notEqual(tilted([1, 0, 0, 0]), tilted([0, 1, 0, 0]));
  assert.notEqual(original, tilted([1, 0, 0, 0]));
});

test('grid games still redraw for a tile color change', () => {
  const key = createGamePictureKey();
  const board = [{ x: 1, y: 2, color: '#aabbcc' }];
  assert.equal(key(board), key(structuredClone(board)));
  assert.notEqual(key(board), key([{ ...board[0], color: '#000000' }]));
});

