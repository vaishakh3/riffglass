import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { graphics } from '../src/artifacts.mjs';
import { applyControlPatch, controlPatch } from '../src/control-value.mjs';
import { targetControls } from '../src/project-controls.mjs';
import { core, loadProject } from '../src/project.mjs';

const root = fileURLToPath(new URL('../docs/examples/waymark/', import.meta.url));
const sources = new Map(), original = loadProject(root, sources);
const overlay = source => loadProject(root, new Map(), { overlay: new Map([['main.rg', source]]) });
const ms = n => core.fraction(BigInt(n), 1000n);
const byId = (nodes, id) => nodes.find(node => node.id === id);
const part = (mesh, key) => mesh.find(p => p.key === key);
const tilt = (pose, vector) => pose.tilt ? core.rotated(pose.tilt, vector) : vector;

function edit(values) {
  const source = sources.get('main.rg');
  const patches = Object.entries(values).map(([key, value]) =>
    controlPatch(source, original.program.declarations.get('main.rg#' + key), value));
  return overlay(patches.sort((a, b) => b.offset - a.offset).reduce(applyControlPatch, source));
}

function film(project, name, seconds) {
  const { value, fps } = project.plan(project.target(name));
  const reel = core.timeline(value);
  assert.equal(core.asNumber(fps), 24);
  assert.equal(core.asNumber(reel.duration), seconds);
  const { nodes } = reel.segments[0].clip.scene;
  return { reel, nodes, buses: reel.audioBuses.map(b => b.name).sort() };
}

// Make independent specimens using the example's lettering recipe, without
// its time arithmetic. Pitch and the half-turn of a leaf preserve the X
// coordinates of the ink relative to the card. No fixed tessellation hashes.
function columns(mesh, face) {
  const card = part(mesh, face + '/card'), ink = part(mesh, face + '/ink');
  assert.ok(card && ink, face);
  return new Set(ink.polygons.flatMap(polygon => polygon.map(([x]) =>
    Math.round((x + ink.center[0] - card.center[0]) * 1e6))));
}

function specimens() {
  const faces = Array.from({ length: 10 }, (_, n) => ['top', 'bottom'].map(side => [n, side])).flat();
  const cards = faces.map(([n, side]) =>
    `flap(typeMetal(${n}), "#eeeeee", ${side === 'top'}).namespaceParts("d${n}${side}")`);
  const project = overlay(`use "flip.rg"
input Cards: Mesh = merge([${cards.join(', ')}])
export Cards to "cards.glb"`);
  const { value } = project.plan(project.target('Cards'));
  return new Map(faces.map(([n, side]) => [n + side, columns(value, 'd' + n + side)]));
}

let reference;
function checkInk(mesh, face, digit, side = face) {
  reference ??= specimens();
  assert.deepEqual(columns(mesh, face), reference.get(digit + side), face + ' should show ' + digit);
}

test('Waymark exposes the shared clock, separate captions and a static 08:17 in Daybreak', () => {
  for (const [name, type, path] of [['Waymark', 'Mesh', 'waymark.glb'], ['Daybreak', 'Video', 'daybreak.mp4'],
    ['LastTrain', 'Video', 'last-train.mp4']]) {
    const target = original.target(name);
    assert.deepEqual([target.type, target.path], [type, path]);
    const controls = Object.fromEntries(targetControls(original, sources, name).map(c => [c.label, c.value]));
    assert.equal(controls.Minute, 17);
    assert.equal(controls['Opening caption'], name === 'Daybreak' ? 'CATCH THE LIGHT' : undefined);
    assert.equal(controls['Station name'], name === 'LastTrain' ? 'PARK STREET' : undefined);
    assert.equal(controls['Closing caption'], name === 'LastTrain' ? 'HOME BY NINE' : undefined);
  }
  const { nodes, reel, buses } = film(original, 'Daybreak', 4);
  assert.deepEqual(buses, ['glass', 'morning']);
  assert.ok(reel.cameraAt(core.zero).eye[0] > 0 && reel.cameraAt(ms(3900)).eye[0] < 0);
  assert.ok(part(byId(nodes, 'title').mesh, 'type'));
  const mesh = byId(nodes, 'timepiece').mesh;
  for (const key of ['crown', 'crest', 'colon', 'face', 'back']) assert.ok(part(mesh, key), key);
  assert.ok(mesh.some(p => p.key?.endsWith('/foot')));
  let left = -Infinity;
  for (const [i, prefix] of ['h1', 'h2', 'm1', 'm2'].entries()) {
    const x = part(mesh, prefix + '/top/card').center[0];
    assert.ok(x > left, prefix + ' is in reading order');
    left = x;
    for (const face of ['top', 'bottom']) checkInk(mesh, prefix + '/' + face, '0817'[i], face);
  }
});

function landing(leaf, fixed, clockwork, when) {
  assert.equal(leaf.parent, 'housing');
  const up = offset => {
    const pose = core.samplePose(leaf, ms(when + offset));
    assert.deepEqual(pose.position, leaf.pose.position);
    return tilt(pose, [0, 1, 0]);
  };
  assert.ok(up(-360)[1] > 0.999 && up(-84)[2] > 0.5, 'card falls outwards');
  assert.ok(up(0)[1] < -0.9999999 && up(38)[1] > -0.999 && up(88)[1] < -0.9999999, 'impact, rebound, settle');
  for (const [side, face, offset] of [['before', 'top', -360], ['after', 'bottom', 88]]) {
    const pose = core.samplePose(leaf, ms(when + offset));
    const center = tilt(pose, part(leaf.mesh, side + '/card').center).map((v, i) => v + pose.position[i]);
    const back = part(fixed.mesh, face + '/card').center.map((v, i) => v + fixed.pose.position[i]);
    assert.ok(Math.hypot(center[0] - back[0], center[1] - back[1]) < 1e-6 && center[2] > back[2], side + ' covers ' + face);
  }
  const at = offset => clockwork.filter(a => core.compare(a.start, ms(when + offset)) === 0);
  assert.equal(at(0).length, 2, leaf.id + ' slap and latch');
  assert.equal(at(88).length, 1, leaf.id + ' rebound');
  assert.ok(at(0).every(a => a.pan * leaf.pose.position[0] > 0), 'impact panned to the moving card');
}

for (const [before, after, seconds] of [['0816', '0817', 4], ['0759', '0800', 2], ['0829', '0830', 8]]) {
  test('LastTrain flips ' + before + ' to ' + after + ' with synchronized strikes in ' + seconds + 's', () => {
    const project = seconds === 4 ? original : edit({ minute: Number(after.slice(2)), duration: seconds });
    const { nodes, reel, buses } = film(project, 'LastTrain', seconds);
    assert.deepEqual(buses, ['clockwork', 'rails', 'signal']);
    const clockwork = reel.audio.filter(a => a.bus.name === 'clockwork' && a.gain > 0 && a.bus.gain > 0);
    for (const id of ['station', 'notice']) assert.ok(part(byId(nodes, id).mesh, 'type'));
    const notice = byId(nodes, 'notice');
    const facing = time => tilt(core.samplePose(notice, time), [0, 0, 1])[2];
    assert.ok(facing(ms(seconds * 500)) < -0.9 && facing(ms(seconds * 900)) > 0.9, 'notice turns to face the viewer');
    const housing = byId(nodes, 'housing').mesh;
    for (const face of ['top', 'bottom']) checkInk(housing, 'h1/' + face, 0, face);
    let left = part(housing, 'h1/top/card').center[0];
    for (const [i, id, delay] of [[1, 'hours', 126], [2, 'tens', 66], [3, 'minutes', 0]]) {
      const fixed = byId(nodes, id), leaf = byId(nodes, id + 'Leaf');
      assert.equal(fixed.parent, 'housing');
      const x = fixed.pose.position[0] + part(fixed.mesh, 'top/card').center[0];
      assert.ok(x > left, id + ' is in reading order');
      left = x;
      assert.equal(Boolean(leaf), before[i] !== after[i], id);
      // Initially the leaf covers the next top. Once it falls it covers
      // the old bottom, exposing the two halves of the new digit.
      checkInk(fixed.mesh, 'top', after[i]);
      checkInk(fixed.mesh, 'bottom', before[i]);
      if (leaf) {
        checkInk(leaf.mesh, 'before', before[i], 'top');
        checkInk(leaf.mesh, 'after', after[i], 'bottom');
        landing(leaf, fixed, clockwork, seconds * 500 + delay);
      }
    }
    assert.equal(clockwork.length, 7 * nodes.filter(n => n.id.endsWith('Leaf')).length);
  });
}

test('Waymark signs hold both one letter and long names inside the trim', () => {
  for (const [station, lastLine, short] of [['I', 'I', true], ['ST. JOHN’S NORTH', 'A TRAIN TO THE COAST', false]]) {
    const { nodes } = film(edit({ station, lastLine }), 'LastTrain', 4);
    for (const [id, width, height, depth] of [['station', 0.185, 0.0162, 0.0015], ['notice', 0.15, 0.0106, 0.0013]]) {
      const { mesh } = byId(nodes, id);
      const bounds = graphics.bounds(mesh.filter(p => p.key === 'type'));
      const [w, h, d] = bounds.map(([lo, hi]) => hi - lo);
      assert.ok(w <= width + 1e-9 && h <= height + 1e-9);
      assert.ok(Math.abs(h / height - d / depth) < 1e-7);
      assert.ok(short ? Math.abs(h - height) < 1e-9 : Math.abs(w - width) < 1e-9);
      // Even after the lettering shrinks, its back meets the sign face.
      const surface = graphics.bounds(mesh.filter(p => p.key !== 'type'))[2][1];
      assert.ok(bounds[2][0] <= surface + 1e-9 && surface - bounds[2][0] < 0.0021, id);
    }
  }
});
