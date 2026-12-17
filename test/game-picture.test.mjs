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


// Compare against the public replay key even when a producer reuses
// mutable input arrays. Neither path may bake a mesh or inspect pixels.
test('live redraw remembers scalar values, order, lights and the exact render size', () => {
  const oracle = createGamePictureKey(), live = createGamePictureKey();
  const asset = () => ({ get pixels() { assert.fail('read a texture or mesh'); } });
  const box = asset(), body = asset(), texture = asset();
  const a = { id: 'lamp', position: [1, 2, 3], yaw: 0, scale: 1, mesh: box };
  const b = { id: 'glass', position: [0, 1, 0], yaw: 1, scale: 2,
    instance: { mesh: body, spin: [0, 0, 0, 1] }, get mesh() { assert.fail('baked geometry'); } };
  const scene = { view: { eye: [1, 2, 3], lens: { focus: 10 } }, background: '#ffeebb', fieldTime: 0,
    light: { lamps: [{ strength: 1 }], skyStrength: 0.1, spheres: [{ subject: 'lamp', radius: 1 }],
      image: { texture, shown: true }, water: { speed: 0.7 } }, objects: [a, b] };
  let previous;
  const compare = (expected, w = 840, h = 472) => {
    const current = `${w}x${h}:${oracle(scene)}`;
    assert.equal(previous === current, expected);
    assert.equal(live.same(scene, w, h), expected);
    previous = current;
  };
  compare(false);
  scene.objects = [{ ...a, position: a.position.slice() }, b];
  compare(true);
  compare(false, 1600);
  compare(false, 1600, 900);
  compare(false);
  for (const change of [
    () => scene.view.eye[2]++, () => scene.view.lens.focus++,
    () => scene.light.lamps[0].strength++, () => scene.light.skyStrength++,
    () => scene.light.spheres[0].radius++, () => scene.light.water.speed++,
    () => scene.light.image.texture = asset(), () => scene.light.image.shown = false,
    () => scene.background = '#ffccee', () => scene.fieldTime += Number.EPSILON,
    () => b.id = 'lamp', () => b.instance.spin[3]--, () => b.instance.mesh = asset(),
    () => scene.objects[0].position[0] += Number.EPSILON, () => b.scale++, () => b.yaw++,
    () => scene.objects.reverse(), () => scene.objects.pop(), () => scene.objects.push(a),
    () => a.mesh = [{ material: { opacity: 0.6 } }], () => a.mesh = [{ fields: { code: [['time']] } }],
  ]) {
    change();
    compare(false);
    compare(true);
  }
  live.reset();
  assert.equal(live.same(scene, 840, 472), false);
  assert.equal(live.same(scene, 840, 472), true);
});

test('live redraw checks held poses, changing targets and waves without reading the lazy mesh', () => {
  const key = createGamePictureKey(), oracle = createGamePictureKey();
  const body = {}, actor = { full: {}, rest: body, clip: { name: 'fade' }, seconds: 1,
    blend: { clip: {}, seconds: 0, amount: 0 } };
  const amounts = [['up', 0], ['down', 1]];
  const tile = { get mesh() { assert.fail('baked geometry'); } };
  const o = Object.assign(Object.create(tile), { actor, morph: { rest: body, amounts }, turns: { tilt: [1, 0, 0, 0] } });
  const scene = { objects: [o, Object.assign(Object.create(tile), { waved: {}, wave: 0, drift: 0 })] };
  let old = oracle(scene);
  assert.equal(key.same(scene), false);
  for (const change of [
    () => actor.seconds++, () => actor.clip = { name: 'fade' }, () => actor.blend.clip = {},
    () => actor.blend.seconds++, () => actor.blend.amount = 0.125, () => delete actor.blend,
    () => amounts[1][1] += Number.EPSILON, () => amounts[0][0] = 'open', () => amounts.reverse(),
    () => amounts.pop(), () => delete o.morph, () => o.turns.tilt[1]++,
    () => scene.objects[1].waved = {}, () => scene.objects[1].wave++, () => scene.objects[1].drift++,
  ]) {
    assert.equal(key.same(scene), true);
    change();
    const now = oracle(scene);
    assert.notEqual(old, now);
    assert.equal(key.same(scene), false);
    old = now;
  }
  // A reflecting actor may tumble after all the clip clocks stop.
  o.turns.tumble = [1, 2];
  assert.equal(key.same(scene), false);
  assert.equal(key.same(scene), false);
  delete o.turns.tumble;
  assert.equal(key.same(scene), false);
  assert.equal(key.same(scene), true);
});

test('grid and stage frames can switch and force a fresh redraw', () => {
  const key = createGamePictureKey();
  const grid = [{ x: 1, y: 2, color: '#aabbcc' }];
  assert.equal(key.same(grid), false);
  assert.equal(key.same(structuredClone(grid)), true);
  grid[0].color = '#331122';
  assert.equal(key.same(grid), false);
  assert.equal(key.same({ objects: [] }), false);
  assert.equal(key.same(grid), false);
});
