import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import { graphics } from '../src/artifacts.mjs';
import * as bake from '../src/bake.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { openOfflineWebGL } from '../src/offline-webgl.mjs';

const seaSource = ({ sea = 'sheet(40m, 20m, 8, 4).waving([wave(10m, 1m, 0deg, 0, 2)])', sky = 'daylight(point3(-0.3m, 0.12m, -1m))', look = '.graded(0.3, "aces")', view = 'perspective(point3(6m, 5m, 30m), point3(0m, 1m, 0m), 55deg)' } = {}) => `input sky: Texture = ${sky}
const sea = ${sea}
const view = ${view}
const stage = scene3d([object3d("sea", sea.paint("#0a2f3c").material(0.0, 0.1), point3(0m, 0m, 0m)), object3d("crate", box(4m, 4m, 4m), point3(0m, 3m, 0m))], view)
    .lit(point3(-0.3m, 0.12m, -1m), "#fff4e0", 3, "#ffffff", 1).withSkyImage(sky, 1, true)${look}
video Sea { sequence [sceneShot(stage, duration = 4s)] }
export Sea to "sea.mp4" at 30fps
`;

function sea(t, options) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-ocean-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), seaSource(options));
  const project = loadProject(root);
  const edit = core.timeline(project.plan(project.target('Sea')).value);
  return seconds => edit.sample(core.decimal(seconds));
}

// Every corner of a mesh of solid parts, in the object's own space.
const corners = mesh => mesh.flatMap(part => part.polygons.flatMap(polygon => polygon.map(point => point.map((value, axis) => value + part.center[axis]))));

test('a sheet is a flat grid of faces, split into parts a solid can hold', t => {
  const [water] = sea(t, { sea: 'sheet(40m, 20m, 8, 4)' })(0).objects;
  assert.equal(water.mesh.length, 1);
  assert.equal(water.mesh[0].polygons.length, 32);
  const points = corners(water.mesh);
  assert.ok(points.every(([x, y, z]) => y === 0 && Math.abs(x) <= 20 && Math.abs(z) <= 10));
  assert.equal(Math.max(...points.map(point => point[0])), 20);
  const large = sea(t, { sea: 'sheet(40m, 40m, 128, 128)' })(0).objects[0].mesh;
  assert.equal(large.reduce((count, part) => count + part.polygons.length, 0), 128 * 128);
  assert.ok(large.every(part => part.polygons.length <= 4096));
  for (const [source, message] of [['sheet(40m, 20m, 0, 4)', /1 to 512 faces/], ['sheet(40m, 20m, 8, 513)', /1 to 512 faces/], ['sheet(0m, 20m)', /Mesh dimensions/]]) {
    assert.throws(() => sea(t, { sea: source }), { code: 'RG302', message });
  }
});

test('sharing identical GPU vertices preserves the triangle stream, hard normals, colors and UV seams', t => {
  const scene = sea(t, { sea: 'sheet(40m, 20m, 32, 24)' })(0);
  const [water, cube] = scene.objects.map(o => o.mesh);
  const picture = { id: 'textured' };
  const first = { ...water[0], texture: picture };
  const joined = graphics.stageGeometry([first], true);
  assert.equal(joined.vertices.length / joined.stride, 33 * 25);
  const mixed = [first, ...cube, { ...first, color: '#ff1234' },
    { ...first, uvs: first.uvs.map(face => face.map(([u, v]) => [1 - u, v])) }];
  const before = graphics.stageGeometry(mixed);
  const after = graphics.stageGeometry(mixed, true);
  assert.deepEqual(after.ranges, before.ranges);
  assert.equal(after.solid, before.solid);
  assert.equal(after.indices.length, before.indices.length);
  assert.ok(after.vertices.length < before.vertices.length / 2);
  const stream = ({ indices, vertices, stride }) => {
    const packed = new Float32Array(indices.length * stride);
    for (const [i, corner] of indices.entries()) packed.set(vertices.subarray(corner * stride, (corner + 1) * stride), i * stride);
    return packed;
  };
  assert.deepEqual(stream(after), stream(before));
});

test('a waving mesh stands where its waves put it at the scene time', t => {
  const at = sea(t);
  const still = corners(sea(t, { sea: 'sheet(40m, 20m, 8, 4)' })(0).objects[0].mesh);
  for (const seconds of [0, 0.5, 1.25]) {
    const [water] = at(seconds).objects;
    assert.equal(water.wave, seconds);
    assert.ok(water.waved[0].waves, 'The object keeps its mesh at rest for a recording and for WebGL delivery.');
    // One wave 10 m long and 1 m high toward +x at 2 m/s, with no steepness: points only rise and fall.
    for (const [index, [x, y, z]] of corners(water.mesh).entries()) {
      const [restX, , restZ] = still[index];
      assert.ok(Math.abs(x - restX) < 1e-9 && Math.abs(z - restZ) < 1e-9);
      assert.ok(Math.abs(y - 0.5 * Math.sin(2 * Math.PI / 10 * (restX - 2 * seconds))) < 1e-9, `Height ${y} at ${restX} after ${seconds}s`);
    }
  }
  assert.deepEqual(at(0.5).objects[0].mesh, at(0.5).objects[0].mesh);
  // The normal at a point leans against the slope there: d(height)/dx = amplitude * k * cos(phase).
  const { polygons, normals, center } = at(0).objects[0].mesh[0];
  const [x] = polygons[0][0].map((value, axis) => value + center[axis]);
  const slope = 0.5 * 2 * Math.PI / 10 * Math.cos(2 * Math.PI / 10 * x);
  const expected = [-slope, 1, 0].map(value => value / Math.hypot(slope, 1));
  for (const [axis, value] of normals[0][0].entries()) assert.ok(Math.abs(value - expected[axis]) < 1e-4, `Normal ${normals[0][0]} for ${expected}`);
  // Steepness draws points toward the crest; with no speed given a wave runs as fast as deep water carries it.
  const steep = corners(sea(t, { sea: 'sheet(40m, 20m, 8, 4).waving([wave(10m, 1m, 0deg, 1)])' })(0).objects[0].mesh);
  assert.ok(Math.abs(steep[0][0] - (still[0][0] + 10 / (2 * Math.PI) * Math.cos(2 * Math.PI / 10 * still[0][0]))) < 1e-9);
  const deep = sea(t, { sea: 'sheet(40m, 20m, 8, 4).waving([wave(10m, 1m)])' });
  const rate = Math.sqrt(9.81 * 2 * Math.PI / 10);
  assert.ok(Math.abs(corners(deep(1).objects[0].mesh)[0][1] - 0.5 * Math.sin(2 * Math.PI / 10 * still[0][0] - rate)) < 1e-9);
  // Another kind of part is waved too, as the solid it becomes.
  const ball = at => sea(t, { sea: 'sphere(4m).waving([wave(10m, 1m, 0deg, 0, 2)])' })(at).objects[0].mesh;
  assert.notDeepEqual(corners(ball(0)), corners(ball(1)));
  for (const [source, message] of [['sheet(4m, 4m).waving([])', /1 to 16 waves/], ['sheet(4m, 4m).waving([wave(10m, 3m)])', /quarter as high/],
    ['sheet(4m, 4m).waving([wave(0m, 0m)])', /0.01m to 10000m/], ['sheet(4m, 4m).waving([wave(10m, 1m, 0deg, 2)])', /steepness/]]) {
    assert.throws(() => sea(t, { sea: source }), { code: 'RG302', message });
  }
});

test('daylight is a sky worked out from where the sun stands', t => {
  const size = 160;
  const up = 'perspective(point3(0m, 5m, 30m), point3(0m, 60m, 0m), 70deg)';
  const frame = options => {
    const surface = graphics.raster(size, size);
    graphics.draw(surface, sea(t, options)(0));
    return (x, y) => [...surface.pixels.subarray((y * size + x) * 4, (y * size + x) * 4 + 3)];
  };
  // The view looks toward -z, where the low sun is: the sky is warm near the horizon there and blue overhead.
  const low = frame();
  const [top, horizon] = [low(140, 4), low(140, 60)];
  assert.ok(top[2] > top[0], `Overhead is blue: ${top}`);
  assert.ok(horizon[0] > horizon[2], `The horizon is warm: ${horizon}`);
  // With the sun behind the viewer the same sky is darker ahead; other air gives another sky.
  const behind = frame({ sky: 'daylight(point3(0.3m, 0.12m, 1m))' });
  assert.ok(behind(140, 60).reduce((sum, value) => sum + value) < horizon.reduce((sum, value) => sum + value));
  assert.notDeepEqual(frame({ sky: 'daylight(point3(-0.3m, 0.12m, -1m), 2, 1)' })(140, 4), top);
  assert.deepEqual(frame()(140, 4), top);
  // Clouds change the sky overhead and leave the same clouds each time.
  const cloudy = 'daylight(point3(-0.3m, 0.12m, -1m), 10, 2, 0.005, 0.9)';
  const [clear, clouded] = [frame({ view: up }), frame({ view: up, sky: cloudy })];
  let changed = 0;
  for (let y = 0; y < size; y += 4) for (let x = 0; x < size; x += 4) if (String(clear(x, y)) !== String(clouded(x, y))) changed++;
  assert.ok(changed > 200, `Clouds changed ${changed} of 1600 samples`);
  assert.deepEqual(frame({ view: up, sky: cloudy })(80, 40), clouded(80, 40));
  for (const [sky, message] of [['daylight(point3(0m, 0m, 0m))', /direction/], ['daylight(point3(0m, 1m, 0m), 0)', /turbidity/],
    ['daylight(point3(0m, 1m, 0m), 10, 5)', /rayleigh/], ['daylight(point3(0m, 1m, 0m), 10, 2, 1)', /haze/], ['daylight(point3(0m, 1m, 0m), 10, 2, 0.005, 2)', /clouds/]]) {
    assert.throws(() => sea(t, { sky }), { code: 'RG308', message });
  }
});

test('WebGL delivery waves the mesh in the page and draws the frame the sampled mesh gives', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const at = sea(t, { sea: 'sheet(40m, 20m, 16, 8).waving([wave(10m, 1m, 20deg, 0.6), wave(4m, 0.3m, 300deg, 0.4)])' });
  const offline = await openOfflineWebGL(160, 160, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const scenes = [at(0), at(1.5)];
  const inPage = await offline.render(scenes);
  // Without the mesh at rest, the page is sent each frame's points as the software renderer has them.
  const sent = await offline.render(scenes.map(scene => ({ ...scene, objects: scene.objects.map(({ waved, wave, ...object }) => object) })));
  assert.deepEqual(inPage, sent);
  assert.notDeepEqual(inPage[0], inPage[1]);
});

function pngPixels(bytes) {
  const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  assert.equal(bytes[24], 8);
  const size = { 2: 3, 6: 4 }[bytes[25]];
  const data = [];
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at);
    if (bytes.toString('ascii', at + 4, at + 8) === 'IDAT') data.push(bytes.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const rows = inflateSync(Buffer.concat(data));
  const stride = width * size;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = rows[(stride + 1) * y];
    for (let x = 0; x < stride; x++) {
      const left = x >= size ? raw[y * stride + x - size] : 0;
      const above = y ? raw[(y - 1) * stride + x] : 0;
      const corner = x >= size && y ? raw[(y - 1) * stride + x - size] : 0;
      const guess = left + above - corner;
      const [dl, da, dc] = [Math.abs(guess - left), Math.abs(guess - above), Math.abs(guess - corner)];
      const predicted = [0, left, above, (left + above) >> 1, dl <= da && dl <= dc ? left : da <= dc ? above : corner][filter];
      raw[y * stride + x] = rows[(stride + 1) * y + 1 + x] + predicted;
    }
  }
  // Returns the three color channels of a pixel.
  return (x, y) => [...raw.subarray((y * width + x) * size, (y * width + x) * size + 3)];
}

const poolSource = ({ pool = '.mirroring(0)', post = 'box(2m, 6m, 2m).paint("#ff4020")', lift = '2m', tumble = '', inputs = '' } = {}) => `${inputs}const pool = sheet(40m, 40m, 4, 4).paint("#102030").material(0.0, 0.05)${pool}
const view = perspective(point3(0m, 6m, 20m), point3(0m, 1m, 0m), 50deg)
const stage = scene3d([object3d("pool", pool, point3(0m, 0m, 0m)), object3d("post", ${post}, point3(0m, ${lift}, 0m))${tumble}.motion([poseKey(0s, at = point3(0m, ${lift}, 0m)), poseKey(1s, at = point3(4m, ${lift}, 0m))])], view)
    .lit(point3(1m, 2m, 3m), "#ffffff", 1, "#8090a0", 1)
video Sea { sequence [sceneShot(stage, duration = 1s)] }
export Sea to "sea.mp4" at 30fps
`;

function pool(t, options) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-ocean-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), poolSource(options));
  const project = loadProject(root);
  const edit = core.timeline(project.plan(project.target('Sea')).value);
  return seconds => edit.sample(core.decimal(seconds));
}
const drawn = (scene, size = 160) => {
  const surface = graphics.raster(size, size);
  graphics.draw(surface, scene);
  return (x, y) => [...surface.pixels.subarray((y * size + x) * 4, (y * size + x) * 4 + 3)];
};

test('a mirroring mesh shows the other objects as a level mirror would', t => {
  const [mirror, plain] = [drawn(pool(t)(0)), drawn(pool(t, { pool: '' })(0))];
  // The post stands on the water at the middle column; the view looks down on it, so its image hangs below its foot.
  const red = ([r, g, b]) => r > g + 20 && r > b + 20;
  const foot = Array.from({ length: 160 }, (_, y) => y).findLast(y => mirror(80, y)[0] > 200);
  assert.ok(foot > 40 && foot < 120, `The post ends at row ${foot}`);
  const image = Array.from({ length: 159 - foot }, (_, step) => foot + 1 + step).filter(y => red(mirror(80, y)));
  assert.ok(image.length > 15, `The post's image covers ${image.length} rows below it`);
  assert.equal(image[0], foot + 1, 'The image starts at the foot.');
  // Without mirroring() the water shows the sky there, and away from the image both pictures are the same.
  assert.ok(!red(plain(80, foot + 5)));
  assert.deepEqual(mirror(20, 140), plain(20, 140));
  assert.deepEqual(mirror(80, 20), plain(80, 20));
  // The image is as tall as the post is seen from below the mirror: a post lifted off the water leaves a gap of sky.
  const lifted = drawn(pool(t, { lift: '6m' })(0));
  const base = Array.from({ length: 160 }, (_, y) => y).findLast(y => lifted(80, y)[0] > 200);
  assert.ok(!red(lifted(80, base + 3)), 'Sky shows between a lifted post and its image.');
  assert.ok(Array.from({ length: 159 - base }, (_, step) => base + 1 + step).some(y => red(lifted(80, y))));
  // What lies below the mirror is not shown in it.
  const sunk = drawn(pool(t, { lift: '-4m' })(0));
  assert.ok(!Array.from({ length: 160 }, (_, y) => y).some(y => red(sunk(80, y))));
  // Ripple pushes the image aside where the surface leans, so waves bend it.
  const waves = '.mirroring(20).waving([wave(3m, 0.1m, 0deg, 0)])';
  const still = '.mirroring(0).waving([wave(3m, 0.1m, 0deg, 0)])';
  const [bent, straight] = [drawn(pool(t, { pool: waves })(0)), drawn(pool(t, { pool: still })(0))];
  let moved = 0;
  for (let y = 100; y < 160; y++) for (let x = 40; x < 120; x++) if (red(bent(x, y)) !== red(straight(x, y))) moved++;
  assert.ok(moved > 20, `Ripple moved the image at ${moved} pixels`);
  assert.throws(() => pool(t, { pool: '.mirroring(101)' }), { code: 'RG302', message: /ripple/ });
});

test('WebGL draws a mirror as the software renderer does, frame after frame', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const at = pool(t, { pool: '.mirroring(3.7).waving([wave(10m, 0.2m)])', post: 'box(2m, 6m, 2m).paint("#ff4020").material(0.0, 0.3)' });
  const offline = await openOfflineWebGL(160, 160, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const scenes = [at(0), at(0.5), at(0.9)];
  const frames = await offline.render(scenes);
  for (const [index, bytes] of frames.entries()) {
    const gpu = pngPixels(bytes);
    const soft = drawn(scenes[index]);
    let [worst, red] = [0, 0];
    for (let y = 2; y < 158; y++) for (let x = 2; x < 158; x++) {
      // Compare inside faces and inside the image: edges differ by antialiasing.
      const flat = [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => soft(x + dx, y + dy).every((value, channel) => Math.abs(value - soft(x, y)[channel]) <= 2));
      if (!flat) continue;
      worst = Math.max(worst, ...soft(x, y).map((value, channel) => Math.abs(value - gpu(x, y)[channel])));
      if (y > 100 && soft(x, y)[0] > soft(x, y)[1] + 20) red++;
    }
    assert.ok(worst <= 2, `Frame ${index}: WebGL and software differ by ${worst}`);
    assert.ok(red > 50, `Frame ${index} shows the post's image at ${red} pixels`);
  }
});

test('clear() water shows what lies under it, fainter the deeper it lies', t => {
  const redness = picture => {
    let most = 0;
    for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) most = Math.max(most, picture(x, y)[0] - picture(x, y)[1]);
    return most;
  };
  // A red post stands wholly under the water: its top is 1 m down.
  const [mirror, clear, clearer, deeper] = [{ pool: '.mirroring(0)' }, { pool: '.mirroring(0).clear(4m)' }, { pool: '.mirroring(0).clear(40m)' }, { pool: '.mirroring(0).clear(4m)', lift: '-8m' }]
    .map(options => redness(drawn(pool(t, { lift: '-4m', ...options })(0))));
  assert.ok(mirror < 10, `A mirror hides the post (${mirror})`);
  assert.ok(clear > 40, `Clear water shows it (${clear})`);
  assert.ok(clearer > clear + 20, `Clearer water shows it better (${clearer} against ${clear})`);
  assert.ok(deeper < clear - 20 && deeper > mirror, `Four meters further down it is fainter (${deeper} against ${clear})`);
  // Away from the post, where nothing lies under the water, it is the mirror it was.
  const [plain, seen] = [drawn(pool(t, { lift: '-4m' })(0)), drawn(pool(t, { lift: '-4m', pool: '.mirroring(0).clear(4m)' })(0))];
  assert.deepEqual(seen(10, 150), plain(10, 150));
  assert.throws(() => pool(t, { pool: '.clear(4m)' }), { code: 'RG302', message: /mirroring/ });
  assert.throws(() => pool(t, { pool: '.mirroring(0).clear(0m)' }), { code: 'RG302', message: /0\.01m/ });
});

test('clear() water bends the line of sight by Snell\'s law, so what lies under it looks shallower', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-ocean-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  // A red stripe 1 m deep (z from -0.5 m to 0.5 m) lies on a grey floor 3 m under level water.
  writeFileSync(join(root, 'main.rg'), `const water = sheet(40m, 40m, 4, 4).paint("#102030").mirroring(0).clear(100m)
const stage = scene3d([object3d("water", water, point3(0m, 0m, 0m)), object3d("floor", box(40m, 1m, 40m).paint("#808080"), point3(0m, -3.5m, 0m)), object3d("stripe", box(40m, 0.02m, 1m).paint("#ff2010"), point3(0m, -3m, 0m))], perspective(point3(0m, 6m, 20m), point3(0m, 1m, 0m), 50deg))
    .lit(point3(1m, 2m, 3m), "#ffffff", 1, "#8090a0", 1)
video Sea { sequence [sceneShot(stage, duration = 1s)] }
export Sea to "sea.mp4" at 30fps
`);
  const project = loadProject(root);
  const size = 320;
  const picture = drawn(core.timeline(project.plan(project.target('Sea')).value).sample(core.decimal(0)), size);
  const rows = Array.from({ length: size }, (_, y) => y).filter(y => picture(size / 2, y)[0] > picture(size / 2, y)[1] + 40);
  // Where each row's line of sight meets the floor, bent at the water (sines 4 to 3) or going straight on.
  const focal = size / (2 * Math.tan(25 * Math.PI / 180));
  const long = Math.hypot(5, 20);
  const [forward, up] = [[-5 / long, -20 / long], [20 / long, -5 / long]];
  const floor = (y, bends) => {
    const lean = (size / 2 - y - 0.5) / focal;
    const [dy, dz] = [forward[0] + up[0] * lean, forward[1] + up[1] * lean].map(value => value / Math.hypot(forward[0] + up[0] * lean, forward[1] + up[1] * lean));
    const met = 20 + dz * 6 / -dy;
    const sine = bends ? Math.abs(dz) * 0.75 : Math.abs(dz) / Math.hypot(dy, dz);
    return met - 2.99 * sine / Math.sqrt(1 - sine * sine);
  };
  const expected = bends => Array.from({ length: size }, (_, y) => y).filter(y => Math.abs(floor(y, bends)) <= 0.5);
  const [bent, straight] = [expected(true), expected(false)];
  assert.ok(Math.abs(rows[0] - bent[0]) <= 1 && Math.abs(rows.at(-1) - bent.at(-1)) <= 1, `The stripe shows on rows ${rows[0]} to ${rows.at(-1)}; Snell's law puts it on ${bent[0]} to ${bent.at(-1)}`);
  assert.ok(bent[0] < straight[0] - 3, `A straight line of sight would put it on ${straight[0]} to ${straight.at(-1)}`);
});

test('the surface of clear water is a lens: crests gather the sun below them and troughs spread it', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-ocean-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  const source = (water, sun = '.lit(point3(0m, 1m, 0m), "#ffffff", 1, "#ffffff", 0.1)') => `const water = sheet(24m, 24m, 96, 96).paint("#102030").mirroring(0).clear(100m)${water}
const stage = scene3d([object3d("water", water, point3(2m, 1m, 0m)), object3d("floor", box(24m, 1m, 24m).paint("#808080"), point3(2m, -2m, 0m))], perspective(point3(2m, 25m, 18m), point3(2m, 0m, 0m), 30deg))
    ${sun}
video Sea { sequence [sceneShot(stage, duration = 1s)] }
export Sea to "sea.mp4" at 30fps
`;
  const scene = water => {
    writeFileSync(join(root, 'main.rg'), source(water));
    const project = loadProject(root);
    return core.timeline(project.plan(project.target('Sea')).value).sample(core.decimal(0));
  };
  const waved = scene('.waving([wave(6m, 0.4m, 0deg, 0)])');
  const lens = graphics.waterLens(waved.objects[0]);
  assert.equal(lens.size, 128);
  assert.ok(Math.abs(lens.top - 1.2) < 0.01, `The water's top is at ${lens.top}`);
  assert.deepEqual([lens.x, lens.z, lens.width, lens.depth].map(value => Math.round(value * 100) / 100), [-10, -12, 24, 24]);
  // A wave 6 m long and 0.2 m either way: its slope changes by -(2π/6)² times its height.
  let worst = 0;
  for (const part of waved.objects[0].mesh) for (const polygon of part.polygons) {
    const middle = [0, 1, 2].map(axis => polygon.reduce((sum, point) => sum + point[axis], 0) / polygon.length + part.center[axis]);
    const [column, row] = [Math.floor((middle[0] + 12) / 24 * 128), Math.floor((middle[2] + 12) / 24 * 128)];
    if (column < 2 || column > 125 || row < 2 || row > 125) continue;
    worst = Math.max(worst, Math.abs(lens.values[row * 128 + column] + (2 * Math.PI / 6) ** 2 * middle[1]));
  }
  assert.ok(worst < 0.04, `The lens is off by ${worst} of 0.22 a meter`);
  // A second placement shares the grid, but carries its own bounds.
  const shifted = graphics.waterLens({ ...waved.objects[0], position: [15, -2, 6] });
  assert.equal(shifted.values, lens.values);
  assert.deepEqual([shifted.x, shifted.top, shifted.z], [lens.x + 13, lens.top - 3, lens.z + 6]);
  // A quarter turn points +x along -z, while doubling every length
  // halves the curvature. Compare occupied interior cells of the grid.
  const turned = graphics.waterLens({ ...waved.objects[0], scale: 2, yaw: 90 });
  assert.ok(Math.abs(turned.width - lens.depth * 2) < 1e-10);
  assert.ok(Math.abs(turned.top - (lens.top * 2 - 1)) < 1e-10);
  let matches = 0;
  for (let y = 2; y < 126; y++) for (let x = 2; x < 126; x++) {
    const a = lens.values[y * 128 + x], b = turned.values[(127 - x) * 128 + y];
    if (Math.abs(a) > 0.05 && Math.abs(b) > 0.025) {
      assert.ok(Math.abs(a - b * 2) < 1e-5);
      matches++;
    }
  }
  assert.ok(matches > 4000);
  // Still water has no lens, only a top (a flat part counts as a millimeter thick).
  assert.deepEqual(graphics.waterLens(scene('').objects[0]), { top: 1.0005, size: 0 });
  // Seen from above, the floor 2.5 m under the waves is striped: brighter under crests than under troughs.
  const lit = water => {
    const picture = drawn(scene(water));
    return Array.from({ length: 100 }, (_, step) => picture(30 + step, 80)[0]);
  };
  const [striped, even] = [lit('.waving([wave(3m, 0.4m, 0deg, 0)])'), lit('')];
  const [spread, steady] = [Math.max(...striped) - Math.min(...striped), Math.max(...even) - Math.min(...even)];
  assert.ok(spread > steady + 40, `Waves stripe the floor: its light spans ${spread} code values, ${steady} under still water`);
});

const walledPondSource = `const pool = sheet(24m, 24m, 128, 128).paint("#102030").material(0.0, 0.05).mirroring(1.5).stepped([
    ripple(point3(-4m, 0m, -6m), 0s, 0.7m, 2.4m), ripple(point3(5m, 0m, -8m), 0.5s, 0.7m, 2.4m)], 24m, 24m, 2.4, 6s, 128, "plain")
const view = perspective(point3(0m, 9m, 17m), point3(0m, 0m, 0m), 50deg)
const stage = scene3d([object3d("pool", pool, point3(0m, 0m, 0m)), object3d("wall", box(26m, 4m, 1m).paint("#ff4020"), point3(0m, -1.4m, -12.45m))], view)
    .lit(point3(1m, 2m, 3m), "#ffffff", 1, "#ffffff", 3)
video Sea { sequence [sceneShot(stage, duration = 4s)] }
export Sea to "sea.mp4" at 30fps
`;

// Every pixel of water that touches the wall's foot from below, and how many of them do not show the red wall.
function wallFoot(picture, size) {
  const red = ([r, g, b]) => r > g + 20 && r > b + 20;
  let [water, bare] = [0, 0];
  for (let x = size / 4; x < size * 3 / 4; x++) {
    const foot = Array.from({ length: size / 2 }, (_, y) => y).findLast(y => red(picture(x, y)) && picture(x, y)[1] > 105 && picture(x, y)[2] < 80);
    if (foot === undefined) continue;
    water++;
    for (const below of [1, 2]) if (!red(picture(x, foot + below))) bare++;
  }
  return [water, bare];
}

test('rippling water at the foot of a low wall mirrors the wall, not the sky over it', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-ocean-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), walledPondSource);
  const project = loadProject(root);
  const edit = core.timeline(project.plan(project.target('Sea')).value);
  const scenes = [1.5, 2.5, 3.5].map(seconds => edit.sample(core.decimal(seconds)));
  const offline = await openOfflineWebGL(320, 320, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const frames = await offline.render(scenes);
  for (const [index, scene] of scenes.entries()) for (const [name, picture] of [['software', drawn(scene, 320)], ['WebGL', pngPixels(frames[index])]]) {
    const [water, bare] = wallFoot(picture, 320);
    assert.ok(water > 100, `Frame ${index} in ${name}: the wall's foot shows in ${water} columns`);
    assert.equal(bare, 0, `Frame ${index} in ${name}: ${bare} pixels at the wall's foot show the sky`);
  }
});

test('WebGL draws clear water as the software renderer does', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const at = pool(t, { pool: '.mirroring(3.7).clear(6m).waving([wave(10m, 0.4m)])', post: 'box(6m, 6m, 6m).paint("#ff4020").material(0.0, 0.3)', lift: '-4m' });
  const offline = await openOfflineWebGL(160, 160, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const scenes = [at(0), at(0.5), at(0.9)];
  const frames = await offline.render(scenes);
  for (const [index, bytes] of frames.entries()) {
    const gpu = pngPixels(bytes);
    const soft = drawn(scenes[index]);
    let [worst, red] = [0, 0];
    for (let y = 2; y < 158; y++) for (let x = 2; x < 158; x++) {
      const flat = [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => soft(x + dx, y + dy).every((value, channel) => Math.abs(value - soft(x, y)[channel]) <= 2));
      if (!flat) continue;
      worst = Math.max(worst, ...soft(x, y).map((value, channel) => Math.abs(value - gpu(x, y)[channel])));
      if (soft(x, y)[0] > soft(x, y)[1] + 20) red++;
    }
    assert.ok(worst <= 2, `Frame ${index}: WebGL and software differ by ${worst}`);
    assert.ok(red > 50, `Frame ${index} shows the sunk box at ${red} pixels`);
  }
});

const fine = 'input fine: Texture = relief(noise(64, 8, 3, "#000000", "#ffffff", 3), 2)\n';

test('drifting ripples move over a mirror and glint toward the sun', t => {
  const at = pool(t, { inputs: fine, pool: '.mirroring(3.7).drifting(fine, 4)' });
  const [first, later, still] = [drawn(at(0)), drawn(at(0.5)), drawn(pool(t, { inputs: fine, pool: '.mirroring(3.7).drifting(fine, 0)' })(0.5))];
  // The object tells the scene's time; the mesh itself is the same at every time.
  assert.equal(at(0.5).objects[0].drift, 0.5);
  assert.equal(at(0).objects[0].mesh, at(0.5).objects[0].mesh);
  const flat = drawn(pool(t, { pool: '.mirroring(3.7)' })(0));
  let [moved, held, rough] = [0, 0, 0];
  for (let y = 110; y < 160; y++) for (let x = 0; x < 50; x++) {
    if (first(x, y).some((value, channel) => Math.abs(value - later(x, y)[channel]) > 1)) moved++;
    if (first(x, y).some((value, channel) => Math.abs(value - still(x, y)[channel]) > 1)) held++;
    if (first(x, y).some((value, channel) => Math.abs(value - flat(x, y)[channel]) > 1)) rough++;
  }
  assert.ok(moved > 500, `The ripples changed ${moved} pixels in half a second`);
  assert.equal(held, 0, 'At speed 0 the ripples stay.');
  assert.ok(rough > 500, `The ripples change the still mirror at ${rough} pixels`);
  // The post still shows in the water.
  const foot = Array.from({ length: 160 }, (_, y) => y).findLast(y => first(80, y)[0] > 200);
  // Seen from above, water mirrors little: the post's image is faint, and redder than the water beside it.
  const rows = Array.from({ length: 159 - foot }, (_, step) => foot + 1 + step);
  const tinted = rows.filter(y => first(80, y)[0] - first(80, y)[2] > first(40, y)[0] - first(40, y)[2] + 4).length;
  assert.ok(tinted > 10, `The post's image shows on ${tinted} rows`);
  // Drifting water can be clear() too: a red post 1 m under it shows through, under ripples that still drift over it.
  const redness = picture => {
    let [most, count] = [0, 0];
    for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
      const red = picture(x, y)[0] - picture(x, y)[1];
      most = Math.max(most, red);
      if (red > 30) count += x + 160 * y;
    }
    return [most, count];
  };
  const sunk = options => pool(t, { inputs: fine, lift: '-4m', ...options });
  const through = sunk({ pool: '.mirroring(3.7).drifting(fine, 4).clear(4m)' });
  const [hidden, shown, shifted] = [redness(drawn(sunk({ pool: '.mirroring(3.7).drifting(fine, 4)' })(0))), redness(drawn(through(0))), redness(drawn(through(0.5)))];
  assert.ok(hidden[0] < 10, `Drifting water that is not clear hides the post (${hidden[0]})`);
  assert.ok(shown[0] > 40, `Clear drifting water shows it (${shown[0]})`);
  assert.notEqual(shifted[1], shown[1], 'The ripples over the post still drift');
  assert.throws(() => pool(t, { inputs: fine, pool: '.drifting(fine)' }), { code: 'RG302', message: /mirroring/ });
  assert.throws(() => pool(t, { inputs: fine, pool: '.mirroring().drifting(fine, 101)' }), { code: 'RG302', message: /speed/ });
  assert.throws(() => pool(t, { inputs: fine, pool: '.mirroring().drifting(fine, 1, "red")' }), { code: 'RG302', message: /hex/ });
});

test('WebGL draws drifting water as the software renderer does', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const at = pool(t, { inputs: fine, pool: '.mirroring(3.7).drifting(fine, 2).waving([wave(10m, 0.2m)])', post: 'box(2m, 6m, 2m).paint("#ff4020").material(0.0, 0.3)' });
  const offline = await openOfflineWebGL(160, 160, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const scenes = [at(0), at(0.9)];
  const frames = await offline.render(scenes);
  for (const [index, bytes] of frames.entries()) {
    const gpu = pngPixels(bytes);
    const soft = drawn(scenes[index]);
    let [far, sum, count] = [0, 0, 0];
    for (let y = 2; y < 158; y++) for (let x = 2; x < 158; x++) {
      const gap = Math.max(...soft(x, y).map((value, channel) => Math.abs(value - gpu(x, y)[channel])));
      if (gap > 4) far++;
      sum += gap;
      count++;
    }
    // Edges differ by antialiasing; elsewhere the two agree.
    assert.ok(sum / count < 1 && far < count / 50, `Frame ${index}: mean difference ${sum / count}, ${far} pixels apart`);
  }
});

test('a tumbling object turns about its own axes over scene time', t => {
  const at = pool(t, { pool: '', post: 'box(2m, 6m, 2m).paint("#ff4020")', tumble: '.tumbling(90deg, 0deg)' });
  const points = seconds => corners(at(seconds).objects[1].mesh);
  const reach = list => [0, 1, 2].map(axis => Math.max(...list.map(point => Math.abs(point[axis]))));
  // Upright, the post reaches 3 m up; a quarter turn about its x axis lays it along z.
  for (const [seconds, expected] of [[0, [1, 3, 1]], [0.5, [1, Math.SQRT2 * 2, Math.SQRT2 * 2]]]) {
    for (const [axis, value] of reach(points(seconds)).entries()) assert.ok(Math.abs(value - expected[axis]) < 1e-9, `After ${seconds}s: ${reach(points(seconds))}`);
  }
  const rolled = pool(t, { pool: '', tumble: '.tumbling(0deg, 180deg)' });
  for (const [axis, value] of reach(corners(rolled(0.5).objects[1].mesh)).entries()) assert.ok(Math.abs(value - [3, 1, 1][axis]) < 1e-9);
  // The object's place and yaw are as before, and the same time gives the same mesh.
  assert.deepEqual(at(0.5).objects[1].position, pool(t, { pool: '' })(0.5).objects[1].position);
  assert.equal(at(0.5).objects[1].mesh, at(0.5).objects[1].mesh);
  assert.throws(() => pool(t, { tumble: '.tumbling(4000deg)' }), { code: 'RG308', message: /3600/ });
});

test('WebGL delivery sends a mesh once and again after the page has let it go', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  // A tumbling object is a new mesh at every time, so 300 frames pass the 256 meshes a page keeps.
  const at = pool(t, { pool: '.mirroring(0)', tumble: '.tumbling(90deg, 40deg)' });
  const offline = await openOfflineWebGL(64, 64, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const scenes = Array.from({ length: 300 }, (_, index) => at(index / 301));
  const [first] = await offline.render([scenes[0]]);
  const batches = [];
  for (let from = 0; from < scenes.length; from += 50) batches.push(offline.render(scenes.slice(from, from + 50)));
  const frames = (await Promise.all(batches)).flat();
  assert.deepEqual(frames[0], first);
  assert.notDeepEqual(frames[150], first);
  const again = await offline.render([scenes[299], scenes[0], scenes[150]]);
  assert.deepEqual(again, [frames[299], first, frames[150]]);
});

const landSource = ({ land = 'sheet(100m, 100m, 16, 16).raised(20m, 2, 3, 3)', look = '.withHaze("#efd1b5", 0.02)' } = {}) => `input rock: Texture = noise(64, 2, 3, "#000000", "#ffffff", 3)
const land = ${land}
const view = perspective(point3(0m, 60m, 90m), point3(0m, 10m, 0m), 50deg)
const stage = scene3d([object3d("land", land.withTexture(rock), point3(0m, 0m, 0m))], view, "#efd1b5").lit(point3(1m, 1m, 1m), "#ffffff", 1, "#ffffff", 0.3)${look}
video Sea { sequence [sceneShot(stage, duration = 1s)] }
export Sea to "sea.mp4" at 30fps
`;
function land(t, options) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-ocean-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), landSource(options));
  const project = loadProject(root);
  return core.timeline(project.plan(project.target('Sea')).value).sample(core.decimal(0));
}

test('a raised mesh stands as high as noise() is bright at each point', t => {
  const scene = land(t);
  const [{ mesh }] = scene.objects;
  // Each face is cut into triangles, and a part still holds no more than a solid can.
  assert.equal(mesh.reduce((count, part) => count + part.polygons.length, 0), 16 * 16 * 2);
  assert.ok(mesh.every(part => part.polygons.every(polygon => polygon.length === 3)));
  const pixels = Buffer.from(mesh[0].texture.rgba, 'base64');
  let [low, high] = [Infinity, -Infinity];
  for (const part of mesh) for (const [face, polygon] of part.polygons.entries()) for (const [corner, point] of polygon.entries()) {
    const [x, y, z] = point.map((value, axis) => value + part.center[axis]);
    const [u, v] = part.uvs[face][corner];
    assert.ok(Math.abs(u - (x / 100 + 0.5)) < 1e-9 && Math.abs(v - (z / 100 + 0.5)) < 1e-9);
    // The image's pixel there holds the same value, rounded to a 255th.
    const [column, row] = [Math.min(63, Math.round(u * 64)), Math.min(63, Math.round(v * 64))];
    if (u < 1 && v < 1) assert.ok(Math.abs(y / 20 - pixels[(row * 64 + column) * 4] / 255) < 0.003, `Height ${y} at ${u},${v} for pixel ${pixels[(row * 64 + column) * 4]}`);
    [low, high] = [Math.min(low, y), Math.max(high, y)];
  }
  assert.ok(low >= 0 && high <= 20 && high - low > 5, `Heights run from ${low} to ${high}`);
  // A corner's normal leans against the slope there.
  const part = mesh[0];
  const [a, b, c] = part.polygons[0];
  const flat = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
  const size = Math.hypot(...flat);
  const mean = [0, 1, 2].map(axis => (part.normals[0][0][axis] + part.normals[0][1][axis] + part.normals[0][2][axis]) / 3);
  assert.ok(flat.reduce((sum, value, axis) => sum + value / size * mean[axis], 0) > 0.95, `Normals ${part.normals[0]} for a face toward ${flat.map(value => value / size)}`);
  // Ridged land creases where the noise crosses its middle, and the ridged image keeps step with it.
  const ridged = land(t, { land: 'sheet(100m, 100m, 16, 16).raised(20m, 2, 3, 3, true)' }).objects[0].mesh;
  assert.notDeepEqual(corners(ridged), corners(mesh));
  for (const [source, message] of [['sheet(10m, 10m).raised(0m)', /0.001m to 1000m/], ['sheet(10m, 10m).raised(1m, 0)', /1 to 64 cells/], ['sheet(10m, 10m).raised(1m, 2, 0, 7)', /1 to 6 layers/]]) {
    assert.throws(() => land(t, { land: source }), { code: 'RG302', message });
  }
});

test('haze thickens with the square of distance, the same in WebGL', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const [hazy, clear, thick] = [land(t), land(t, { look: '' }), land(t, { look: '.withHaze("#efd1b5", 0.2)' })];
  const [near, far] = [[80, 150], [80, 60]];
  const soft = [hazy, clear, thick].map(scene => drawn(scene));
  const toward = (pixel, other) => pixel.reduce((sum, value, channel) => sum + Math.abs(value - other[channel]), 0);
  const haze = [0xef, 0xd1, 0xb5];
  // Far land moves further toward the haze color than near land; thick haze leaves only its color.
  assert.ok(toward(soft[0](...far), haze) < toward(soft[1](...far), haze));
  assert.ok(toward(soft[0](...near), soft[1](...near)) < toward(soft[0](...far), soft[1](...far)));
  assert.ok(toward(soft[2](...far), haze) <= 3);
  assert.throws(() => land(t, { look: '.withHaze("#efd1b5", 0)' }), { code: 'RG308', message: /density/ });
  const offline = await openOfflineWebGL(160, 160, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  const [frame] = await offline.render([hazy]);
  const gpu = pngPixels(frame);
  for (const [x, y] of [near, far, [40, 100], [120, 120]]) {
    assert.ok(toward(gpu(x, y), soft[0](x, y)) <= 6, `At ${x},${y}: WebGL ${gpu(x, y)}, software ${soft[0](x, y)}`);
  }
});

test('a ripple is a ring that leaves its place at its start, runs outward and dies away', t => {
  // One ripple from the middle at 1 s: 0.4 m high, 2 m from crest to crest, 3 m/s, fading over 2 s.
  const at = sea(t, { sea: 'sheet(40m, 2m, 80, 1).waving([ripple(point3(0m, 0m, 0m), 1s, 0.4m, 2m, 3, 2s)])' });
  const heights = seconds => new Map(corners(at(seconds).objects[0].mesh).filter(point => point[2] === -1).map(([x, y]) => [x, y]));
  // Before its start the water is still.
  assert.ok([...heights(0.5).values()].every(y => y === 0));
  for (const seconds of [1.5, 2, 3]) {
    const age = seconds - 1;
    for (const [x, y] of heights(seconds)) {
      const behind = Math.hypot(x, 1) - 3 * age;
      const expected = 0.2 * Math.exp(-age / 2 - (behind / 3) ** 2) * Math.cos(Math.PI * behind);
      assert.ok(Math.abs(y - expected) < 1e-9, `Height ${y} at ${x} after ${seconds}s, for ${expected}`);
    }
    // The highest water stands on the ring, 3 m further out each second, and lower as the ripple fades.
    const [peakAt, peak] = [...heights(seconds)].filter(([x]) => x >= 0).reduce((best, entry) => entry[1] > best[1] ? entry : best);
    assert.ok(Math.abs(peakAt - 3 * age) <= 0.5, `The crest stands at ${peakAt} after ${seconds}s`);
    assert.ok(Math.abs(peak - 0.2 * Math.exp(-age / 2)) < 0.02, `The crest is ${peak} high after ${seconds}s`);
  }
  // Ripples and waves add up on one mesh.
  const both = sea(t, { sea: 'sheet(40m, 2m, 80, 1).waving([wave(10m, 1m, 0deg, 0, 2), ripple(point3(0m, 0m, 0m), 1s, 0.4m, 2m, 3, 2s)])' });
  const [sum, waves] = [corners(both(2).objects[0].mesh), corners(sea(t, { sea: 'sheet(40m, 2m, 80, 1).waving([wave(10m, 1m, 0deg, 0, 2)])' })(2).objects[0].mesh)];
  const ring = heights(2);
  for (const [index, [x, y, z]] of sum.entries()) if (z === -1) assert.ok(Math.abs(y - waves[index][1] - ring.get(x)) < 1e-9);
  for (const [source, message] of [['ripple(point3(0m, 0m, 0m), 0s, 0m)', /not 0m/], ['ripple(point3(0m, 0m, 0m), 0s, -101m)', /100m/], ['ripple(point3(0m, 0m, 0m), 0s, 1m, 0m)', /0.01m to 10000m/],
    ['ripple(point3(0m, 0m, 0m), 0s, 1m, 1m, 0)', /speed/], ['ripple(point3(0m, 0m, 0m), 0s, 1m, 1m, 1, 0s)', /fades/]]) {
    assert.throws(() => sea(t, { sea: `sheet(4m, 4m).waving([${source}])` }), { code: 'RG302', message });
  }
});

test('ripples() is a repeating normal map of creased water, by its seed and steepness', t => {
  const { bakeRipples } = bake;
  const size = 128;
  const [made, again, other, steeper] = [bakeRipples(size, 3), bakeRipples(size, 3), bakeRipples(size, 4), bakeRipples(size, 3, 2)];
  assert.deepEqual(made, again);
  assert.notDeepEqual(made, other);
  const lean = pixels => {
    let sum = 0;
    for (let at = 0; at < pixels.length; at += 4) {
      const [x, y, z] = [0, 1, 2].map(channel => pixels[at + channel] / 127.5 - 1);
      assert.ok(z > 0.5 && Math.abs(Math.hypot(x, y, z) - 1) < 0.02 && pixels[at + 3] === 255);
      sum += (x / z) ** 2 + (y / z) ** 2;
    }
    return Math.sqrt(sum / (pixels.length / 2));
  };
  assert.ok(Math.abs(lean(made) - 0.11) < 0.005, `Slopes spread by ${lean(made)}`);
  assert.ok(Math.abs(lean(steeper) - 0.22) < 0.01);
  // It repeats: the step over the image's edge is no larger than the steps within it.
  const step = (a, b) => Math.abs(made[a] - made[b]) + Math.abs(made[a + 1] - made[b + 1]);
  let [within, over] = [0, 0];
  for (let y = 0; y < size; y++) {
    over = Math.max(over, step(y * size * 4, (y * size + size - 1) * 4), step(y * 4, ((size - 1) * size + y) * 4));
    for (let x = 1; x < size; x++) within = Math.max(within, step((y * size + x) * 4, (y * size + x - 1) * 4));
  }
  assert.ok(over <= within, `Over the edge ${over}, within ${within}`);
  const at = pool(t, { inputs: 'input fine: Texture = ripples(128, 3)\n', pool: '.mirroring(3.7).drifting(fine)' });
  assert.equal(at(0).objects.length > 0, true);
  for (const [call, message] of [['ripples(100)', /128, 256 or 512/], ['ripples(128, -1)', /seed/], ['ripples(128, 0, 0)', /steep/], ['ripples(128, 0, 5)', /steep/]]) {
    assert.throws(() => pool(t, { inputs: `input fine: Texture = ${call}\n`, pool: '.mirroring().drifting(fine)' }), { code: 'RG302', message });
  }
});

test('walled() bounces a ripple off straight walls as the rings of drops seen in them', t => {
  const drop = 'ripple(point3(6m, 0m, 0m), 0s, 0.4m, 2m, 3, 20s)';
  const [open, walled] = [`sheet(20m, 20m, 40, 40).waving([${drop}])`, `sheet(20m, 20m, 40, 40).waving([${drop}]).walled(20m, 20m)`].map(source => sea(t, { sea: source }));
  const water = (at, seconds) => {
    const mesh = at(seconds).objects[0].mesh;
    return mesh.flatMap(part => part.polygons.flatMap((polygon, face) => polygon.map((point, corner) => ({ point: point.map((value, axis) => value + part.center[axis]), normal: part.normals[face][corner] }))));
  };
  // Far from the walls the water is at first as without them.
  for (const [index, { point }] of water(walled, 0.5).entries()) if (Math.abs(point[0]) <= 2 && Math.abs(point[2]) <= 2) assert.ok(Math.abs(point[1] - water(open, 0.5)[index].point[1]) < 1e-5);
  // After 2 s the ring, 6 m wide, has met the wall 4 m from the drop: there the water stands twice as high and does not lean across the wall.
  const [bounced, passed] = [water(walled, 2), water(open, 2)];
  let [edge, tall] = [0, 0];
  for (const [index, { point, normal }] of bounced.entries()) {
    if (Math.abs(point[0] - 10) > 1e-9 || Math.abs(point[2]) > 3) continue;
    edge++;
    assert.ok(Math.abs(point[1] - 2 * passed[index].point[1]) < 1e-6, `${point[1]} at the wall for ${passed[index].point[1]} without`);
    assert.ok(Math.abs(normal[0]) < 1e-4, `The water leans ${normal[0]} across the wall`);
    tall = Math.max(tall, Math.abs(point[1]));
  }
  assert.ok(edge > 10 && tall > 0.05, `${edge} points at the wall, ${tall} high`);
  // The ring comes back: 3 m inside the wall the water differs from water without walls.
  assert.ok(bounced.some(({ point }, index) => Math.abs(point[0] - 7) < 1e-9 && Math.abs(point[1] - passed[index].point[1]) > 0.02));
  for (const [source, message] of [[`sheet(4m, 4m).waving([wave(2m, 0.1m)]).walled(4m, 4m)`, /follows waving\(\) with a ripple/], [`sheet(20m, 20m).waving([${drop}]).walled(4m, 4m)`, /between the walls/],
    [`sheet(20m, 20m).waving([${drop}]).walled(20m, 20m, 4)`, /1 to 3 times/], [`sheet(20m, 20m).waving([${drop}]).walled(0m, 20m)`, /apart/], [`sheet(20m, 20m).waving([${drop}]).walled(20m, 20m).walled(20m, 20m)`, /already has walls/]]) {
    assert.throws(() => sea(t, { sea: source }), { code: 'RG302', message });
  }
});

test('stepped() works water out step by step: a drop spreads, bounces off the walls, and a wake stirs it', t => {
  const water = (source, seconds) => {
    const mesh = sea(t, { sea: source })(seconds).objects[0].mesh;
    return mesh.flatMap(part => part.polygons.flatMap((polygon, face) => polygon.map((point, corner) => ({ point: point.map((value, axis) => value + part.center[axis]), normal: part.normals[face][corner] }))));
  };
  const drop = 'sheet(20m, 20m, 40, 40).stepped([ripple(point3(0m, 0m, 0m), 0s, 0.4m, 2m)], 20m, 20m, 4, 100s)';
  const height = (points, x, z) => points.find(({ point }) => Math.abs(point[0] - x) < 1e-9 && Math.abs(point[2] - z) < 1e-9).point[1];
  // At its start the drop is a bump as high as the ripple and as wide as it is long.
  const first = water(drop, 0);
  assert.ok(Math.abs(height(first, 0, 0) - 0.4) < 0.01 && height(first, 1.5, 0) === 0, `${height(first, 0, 0)} at the drop`);
  // After 1.5 s at 4 m/s the ring is 6 m out, the same on every side, and the water beyond it is still.
  const spread = water(drop, 1.5);
  let ring = 0;
  for (const { point: [x, y, z] } of spread) {
    const reach = Math.hypot(x, z);
    if (reach > 5 && reach < 7) ring = Math.max(ring, Math.abs(y));
    if (reach > 8) assert.ok(Math.abs(y) < 2e-3, `${y} at ${reach}m`);
    assert.ok(Math.abs(y - height(spread, -x, z)) < 1e-9 && Math.abs(y - height(spread, z, x)) < 1e-9, `Not alike on every side at ${x}, ${z}`);
  }
  assert.ok(ring > 0.02 && Math.abs(height(spread, 0, 0)) < ring, `The ring stands ${ring} high`);
  // A ripple with a height below 0 presses the water down: the same water upside down.
  const pressed = water(drop.replace('0.4m', '-0.4m'), 1.5);
  for (const { point: [x, y, z] } of spread) assert.ok(Math.abs(y + height(pressed, x, z)) < 1e-9, `Not the same water upside down at ${x}, ${z}`);
  // After 3 s it has met the walls: the water there moves and does not lean across them.
  const met = water(drop, 3);
  let tall = 0;
  for (const { point, normal } of met) {
    if (Math.abs(point[0] - 10) > 1e-9) continue;
    tall = Math.max(tall, Math.abs(point[1]));
    assert.ok(Math.abs(normal[0]) < 1e-9, `The water leans ${normal[0]} across the wall`);
  }
  assert.ok(tall > 0.01, `${tall} high at the wall`);
  // An earlier time after a later one starts again and gives the same water.
  water(drop, 0.5);
  assert.deepEqual(water(drop, 1.5), spread);
  // A wake's maker pushes the water about it as it goes, and leaves none behind or missing once it has stopped.
  const boat = 'sheet(20m, 20m, 40, 40).stepped([wake(point3(-6m, 0m, 0m), point3(6m, 0m, 0m), 0s, 3s, 0.4m, 2m)], 20m, 20m, 8, 100s)';
  const stirred = water(boat, 1.5).filter(({ point }) => Math.hypot(point[0], point[2]) < 3).map(({ point }) => Math.abs(point[1]));
  assert.ok(Math.max(...stirred) > 0.02, `${Math.max(...stirred)} about the maker`);
  assert.ok(water(boat, 0).every(({ point }) => Math.hypot(point[0] + 6, point[2]) < 1.5 || point[1] === 0));
  const after = water(boat, 3.5);
  const mean = after.reduce((sum, { point }) => sum + point[1], 0) / after.length;
  assert.ok(Math.abs(mean) < 2e-3 && after.some(({ point }) => Math.abs(point[1]) > 0.01), `The water stands ${mean} on average after the wake`);
  // A floating object rides stepped water: it stands as high as the water under it.
  const root = mkdtempSync(join(tmpdir(), 'riffglass-stepped-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), `const water = object3d("water", ${drop}, point3(0m, 0m, 0m))
const stage = scene3d([water, object3d("crate", box(1m, 1m, 1m), point3(6m, 3m, 0m)).floating(water, 0)], perspective(point3(6m, 5m, 30m), point3(0m, 1m, 0m), 55deg))
video Sea { sequence [sceneShot(stage, duration = 4s)] }
export Sea to "sea.mp4" at 30fps
`);
  const project = loadProject(root);
  const crate = core.timeline(project.plan(project.target('Sea')).value).sample(core.decimal(1.5)).objects[1];
  assert.ok(Math.abs(crate.position[1] - 3 - height(spread, 6, 0)) < 1e-9 && Math.abs(crate.position[1] - 3) > 0.01, `The crate stands at ${crate.position[1]}`);
  // A drifting floater slides down the water's slope: it keeps its place until the ring reaches it, then moves along the line from the drop,
  // stays between the walls, stands on the water where it has come to, and is at the same place when an earlier time is asked again.
  writeFileSync(join(root, 'main.rg'), `const water = object3d("water", ${drop}, point3(0m, 0m, 0m))
const stage = scene3d([water, object3d("crate", box(1m, 1m, 1m), point3(6m, 3m, 0m)).floating(water, 0, 20), object3d("far", box(1m, 1m, 1m), point3(0m, 3m, -9m)).floating(water, 0, 20), object3d("held", box(1m, 1m, 1m), point3(6m, 3m, 0m)).floating(water, 0), object3d("turner", box(1m, 1m, 1m), point3(6m, 3m, 0m)).floating(water, 0, 20, 3)], perspective(point3(6m, 5m, 30m), point3(0m, 1m, 0m), 55deg))
video Sea { sequence [sceneShot(stage, duration = 4s)] }
export Sea to "sea.mp4" at 30fps
`);
  const drifting = loadProject(root);
  const timeline = core.timeline(drifting.plan(drifting.target('Sea')).value);
  const places = seconds => timeline.sample(core.decimal(seconds)).objects.slice(1, 4).map(object => object.position);
  assert.deepEqual(places(0.2).map(([x, , z]) => [x, z]), [[6, 0], [0, -9], [6, 0]]);
  const [later, early] = [places(3), places(1.5)];
  assert.ok(Math.abs(later[0][0] - 6) > 0.005 && Math.abs(later[0][2]) < 1e-6 && Math.abs(later[1][2] + 9) > 0.005 && Math.abs(later[1][0]) < 1e-6, `Drifted to ${later[0]} and ${later[1]}`);
  assert.deepEqual(later[2].filter((_, axis) => axis !== 1), [6, 0]);
  assert.ok(later.every(([x, , z]) => Math.abs(x) <= 10 && Math.abs(z) <= 10));
  const under = core.timeline(drifting.plan(drifting.target('Sea')).value).sample(core.decimal(3)).objects[0].mesh.flatMap(part => part.polygons.flat());
  const near = under.reduce((best, point) => Math.hypot(point[0] - later[0][0], point[2]) < Math.hypot(best[0] - later[0][0], best[2]) ? point : best);
  assert.ok(Math.abs(later[0][1] - 3 - near[1]) < 0.05, `The crate stands at ${later[0][1] - 3} over water at ${near[1]}`);
  assert.deepEqual(places(1.5), early);
  // A turning floater goes where the unturning one goes, and brings its front, its +z side, round toward the way it moves: along +x is a yaw of 90 degrees.
  const turned = seconds => timeline.sample(core.decimal(seconds)).objects.map(({ position, yaw }) => ({ position, yaw }));
  const [still, pushed] = [turned(0.2), turned(1.7)];
  assert.deepEqual([still[1].yaw, still[4].yaw, pushed[1].yaw], [0, 0, 0]);
  assert.deepEqual(pushed[4].position, pushed[1].position);
  const [moved, way] = [pushed[4].position[0] - 6, pushed[4].yaw];
  assert.ok(Math.abs(moved) > 1e-4 && Math.sign(way) === Math.sign(moved) && Math.abs(way) > 0.5 && Math.abs(way) < 90, `Moved ${moved}m and turned ${way} degrees`);
  assert.deepEqual(places(3), later);
  for (const [source, message] of [['sheet(4m, 4m).stepped([wave(2m, 0.1m)], 4m, 4m)', /ripple\(\) drops, wake\(\) and splash\(\) only/], ['sheet(4m, 4m).stepped([ripple(point3(3m, 0m, 0m), 0s)], 4m, 4m)', /between the walls/],
    ['sheet(4m, 4m).waving([wake(point3(0m, 0m, 0m), point3(1m, 0m, 0m), 0s, 1s)])', /stepped water only/], ['sheet(4m, 4m).stepped([ripple(point3(0m, 0m, 0m), 0s)], 4m, 4m).walled(4m, 4m)', /walls already/],
    ['sheet(4m, 4m).stepped([ripple(point3(0m, 0m, 0m), 0s)], 4m, 4m, 0)', /meters a second/], ['sheet(4m, 4m).stepped([ripple(point3(0m, 0m, 0m), 0s)], 4m, 400m)', /64 times/],
    ['sheet(4m, 4m).stepped([wake(point3(0m, 0m, 0m), point3(1m, 0m, 0m), 0s, 0s)], 4m, 4m)', /lasts more than 0s/]]) {
    assert.throws(() => sea(t, { sea: source }), { code: 'RG302', message });
  }
});

test('stepped() by the "plain" rule steps water from four neighbors, and a splash() pushes it without losing any', t => {
  const heights = (source, seconds) => {
    const mesh = sea(t, { sea: source })(seconds).objects[0].mesh;
    const found = new Map();
    for (const part of mesh) for (const polygon of part.polygons) for (const point of polygon) found.set(`${Math.round((point[0] + part.center[0]) * 16)},${Math.round((point[2] + part.center[2]) * 16)}`, point[1] + part.center[1]);
    return found;
  };
  // 32 cells over 8 m, a quarter meter each, and at speed 1 a step of a quarter meter over the square root of 2. Each point of the sheet stands between four cells, at their mean.
  const pool = (drops, rest = '8m, 8m, 1, 3600s, 32, "plain"') => `sheet(8m, 8m, 32, 32).stepped([${drops}], ${rest})`;
  const tick = 0.25 * Math.SQRT1_2;
  // The same grid stepped here by Three.js's rule: each cell goes to half the sum of its four neighbors less what it was a step before, calmed a little. The drop lies still through the first step. A wall cell's outer neighbor is itself.
  let [before, now] = [new Float64Array(1024), new Float64Array(1024)];
  const cell = (x, z) => Math.max(0, Math.min(31, z)) * 32 + Math.max(0, Math.min(31, x));
  for (let z = 0; z < 32; z++) for (let x = 0; x < 32; x++) {
    const reach = Math.hypot(x - 15.5, z - 15.5) * 0.25;
    if (reach < 1) before[cell(x, z)] = now[cell(x, z)] = 0.4 * (Math.cos(Math.PI * reach) + 1) / 2;
  }
  const dropped = pool('ripple(point3(0m, 0m, 0m), 0s, 0.4m, 2m)');
  const alike = (found, when) => {
    for (let z = 1; z < 32; z++) for (let x = 1; x < 32; x++) {
      const [got, mean] = [found.get(`${(x - 16) * 4},${(z - 16) * 4}`), (now[cell(x - 1, z - 1)] + now[cell(x, z - 1)] + now[cell(x - 1, z)] + now[cell(x, z)]) / 4];
      assert.ok(Math.abs(got - mean) < 1e-6, `${when} at ${x}, ${z}: ${got} for ${mean}`);
    }
  };
  alike(heights(dropped, 0), 'The drop');
  for (let step = 0; step < 20; step++) {
    const next = new Float64Array(1024);
    for (let z = 0; z < 32; z++) for (let x = 0; x < 32; x++) next[cell(x, z)] = ((now[cell(x - 1, z)] + now[cell(x + 1, z)] + now[cell(x, z - 1)] + now[cell(x, z + 1)]) / 2 - before[cell(x, z)]) * Math.exp(-tick / 3600);
    [before, now] = [now, next];
  }
  const later = heights(dropped, 21 * tick);
  alike(later, 'After 20 steps');
  assert.ok(Math.max(...now.map(Math.abs)) > 0.02);
  // The "even" rule gives other water from the same drop.
  const even = heights(pool('ripple(point3(0m, 0m, 0m), 0s, 0.4m, 2m)', '8m, 8m, 1, 3600s, 32'), 21 * tick);
  assert.ok([...later].some(([place, y]) => Math.abs(y - even.get(place)) > 0.01));
  // A splash pushes the water under it down through its time and lifts the rest: as much water after as before, a hollow where it fell, and the same water upside down when it pulls.
  const splashed = heights(pool('splash(point3(0m, 0m, 0m), 0s, 1, 2m, 0.5s)'), 0.6);
  assert.ok(splashed.get('0,0') < -0.05, `${splashed.get('0,0')} under the splash`);
  assert.ok(splashed.get('60,60') > 0, 'The rest of the pool rises');
  const pulled = heights(pool('splash(point3(0m, 0m, 0m), 0s, -1, 2m, 0.5s)'), 0.6);
  for (const [place, y] of splashed) assert.ok(Math.abs(y + pulled.get(place)) < 1e-9, `Not upside down at ${place}`);
  // A step before its start a splash has done nothing.
  assert.ok([...heights(pool('splash(point3(0m, 0m, 0m), 1s, 1, 2m, 0.5s)'), 0.8).values()].every(y => y === 0));
  for (const [source, message] of [
    [pool('splash(point3(0m, 0m, 0m), 0s, 0, 2m, 0.5s)'), /not at 0/],
    [pool('splash(point3(0m, 0m, 0m), 0s, 1, 2m, 0s)'), /lasts more than 0s/],
    [pool('ripple(point3(0m, 0m, 0m), 0s)', '8m, 8m, 1, 4s, 8'), /16 to 512 cells/],
    [pool('ripple(point3(0m, 0m, 0m), 0s)', '8m, 8m, 1, 4s, 32, "odd"'), /"even" or "plain"/],
    ['sheet(8m, 8m, 8, 8).waving([splash(point3(0m, 0m, 0m), 0s)])', /stepped water only/]
  ]) assert.throws(() => sea(t, { sea: source })(0), message);
});

test('WebGL delivery steps the water in the page and draws the frame the sampled mesh gives', { skip: !process.env.RIFFGLASS_CHROME }, async t => {
  const at = sea(t, { sea: 'sheet(20m, 20m, 16, 16).stepped([ripple(point3(2m, 0m, 1m), 0s, 1m, 4m), wake(point3(-6m, 0m, 4m), point3(6m, 0m, 2m), 0s, 3s, 1m, 3m)], 20m, 20m, 4)', view: 'perspective(point3(6m, 12m, 22m), point3(0m, 0m, 0m), 55deg)' });
  const offline = await openOfflineWebGL(160, 160, process.env.RIFFGLASS_CHROME);
  t.after(() => offline.close());
  // The later time first, so the page must start its water again for the earlier one.
  const scenes = [at(2.5), at(1)];
  const inPage = await offline.render(scenes);
  const sent = await offline.render(scenes.map(scene => ({ ...scene, objects: scene.objects.map(({ waved, wave, ...object }) => object) })));
  assert.deepEqual(inPage, sent);
  assert.notDeepEqual(inPage[0], inPage[1]);
});

test('a floating object rises with the water under it and leans with its slope', t => {
  const source = (float, yaw = '0deg', lift = '3m') => `const water = object3d("sea", sheet(40m, 20m, 8, 4).waving([wave(10m, 1m, 0deg, 0, 2)]), point3(0m, 0m, 0m))
const stage = scene3d([water, object3d("crate", box(4m, 4m, 4m), point3(1m, ${lift}, 0m), yaw = ${yaw})${float}], perspective(point3(6m, 5m, 30m), point3(0m, 1m, 0m), 55deg))
video Sea { sequence [sceneShot(stage, duration = 4s)] }
export Sea to "sea.mp4" at 30fps
`;
  const made = text => {
    const root = mkdtempSync(join(tmpdir(), 'riffglass-ocean-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    initializeProject(root, 'stage');
    writeFileSync(join(root, 'main.rg'), text);
    const project = loadProject(root);
    const edit = core.timeline(project.plan(project.target('Sea')).value);
    return seconds => edit.sample(core.decimal(seconds)).objects[1];
  };
  const k = 2 * Math.PI / 10;
  const up = (crate, yaw) => {
    // The face that was the box's top, turned by the object's yaw into the scene.
    const points = corners(crate.mesh);
    const faces = [];
    for (let at = 0; at < points.length; at += 4) {
      const [a, b, c] = [points[at], points[at + 1], points[at + 2]];
      const [u, v] = [b.map((value, axis) => value - a[axis]), c.map((value, axis) => value - a[axis])];
      const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const length = Math.hypot(...normal);
      faces.push(normal.map(value => value / length));
    }
    const [x, y, z] = faces.reduce((best, face) => face[1] > best[1] ? face : best);
    const [cosine, sine] = [Math.cos(yaw * Math.PI / 180), Math.sin(yaw * Math.PI / 180)];
    return [x * cosine + z * sine, y, -x * sine + z * cosine];
  };
  for (const yaw of [0, 90, 30]) {
    const [floats, level, rests] = [made(source('.floating(water)', `${yaw}deg`)), made(source('.floating(water, 0)', `${yaw}deg`)), made(source('', `${yaw}deg`))];
    for (const seconds of [0, 0.7, 2.3]) {
      const phase = k * 1 - 2 * k * seconds;
      const crate = floats(seconds);
      assert.ok(Math.abs(crate.position[1] - 3 - 0.5 * Math.sin(phase)) < 1e-9, `The crate stands at ${crate.position[1]} after ${seconds}s`);
      assert.deepEqual([crate.position[0], crate.position[2]], [1, 0]);
      const slope = [-k * 0.5 * Math.cos(phase), 1, 0];
      const length = Math.hypot(...slope);
      for (const [axis, value] of up(crate, yaw).entries()) assert.ok(Math.abs(value - slope[axis] / length) < 1e-3, `Yaw ${yaw}, ${seconds}s: top faces ${up(crate, yaw)}, water ${slope.map(part => part / length)}`);
      // With no lean the object only rises; the same time gives the same mesh.
      assert.equal(level(seconds).position[1], crate.position[1]);
      assert.deepEqual(level(seconds).mesh, rests(seconds).mesh);
      assert.equal(floats(seconds).mesh, crate.mesh);
    }
  }
  for (const [float, message] of [['.floating(object3d("dry", sheet(4m, 4m), point3(0m, 0m, 0m)))', /waving\(\) mesh/], ['.floating(water, 2)', /0 to 1/], ['.floating(water, 1, 101)', /0 to 100/], ['.floating(water, 1, 0, 1)', /Only a drifting object turns/], ['.floating(water, 1, 1, 101)', /turns toward/],
    ['.floating(object3d("far", sheet(4m, 4m).waving([wave(2m, 0.1m)]), point3(0m, 0m, 0m), yaw = 20deg))', /stands still/]]) {
    assert.throws(() => made(source(float)), { code: 'RG308', message });
  }
});
