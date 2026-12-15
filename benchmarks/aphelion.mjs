// Check every legal eighth-degree aim, then reassemble complete games.
// Each rack starts from a fresh layout and has an independent camera path.
// Run from the repository root with node benchmarks/aphelion.mjs.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { graphics } from '../src/artifacts.mjs';
import { reachable } from '../src/compiler.mjs';
import { recordAuthoredGame } from '../src/game-recording.mjs';
import { core, loadProject } from '../src/project.mjs';
import { positionRays } from '../src/ray-poses.mjs';

const project = loadProject(fileURLToPath(new URL('../docs/examples/aphelion/', import.meta.url)));
const { value, evaluator, textures, meshes } = project.game('Aphelion');
const initial = core.makeAuthoredGame(value, evaluator).snapshot();
const target = project.target('Eclipse');
const program = [...reachable(project.program, target.id)];
const dt = core.tickTime(1, 24);
const idle = { dt, axisX: 0, axisY: 0, pointerPressed: false, pointerDown: false, pointerX: 0, pointerY: 0 };
const noop = () => {};
const dot = (a, b) => a.reduce((v, x, i) => v + x * b[i], 0);
const delta = (a, b) => a.map((v, i) => v - b[i]);
const radius = 0.145;
let ticks = 0, attempts = 0;

function scan(index) {
  const wins = [], routes = {};
  for (let angle = -180; angle < 180; angle += 0.125) {
    attempts++;
    // The launch resets both bodies from the rack index and angle.
    let state = { ...initial.state, index, angle };
    const rails = [];
    for (let i = 0; i < 72; i++) {
      state = evaluator.stepSystem(value.step, state, { ...idle, tick: i + 1, action: !i }, noop, false);
      ticks++;
      if (!state.judge || state.judge === state.age) {
        for (const hit of state.pair[0].impacts) {
          if (!['cloth', 'sun'].includes(hit.id)) rails.push(hit.id);
        }
      }
      if (state.judge && state.age >= state.judge + 22) break;
    }
    assert.ok(state.judge && state.age === state.judge + 22);
    if (state.won) {
      assert.equal(rails.length, index);
      const route = rails.join('/') || 'direct';
      const band = routes[route] ??= { first: angle, count: 0 };
      band.last = angle;
      band.count++;
      wins.push({ angle, rails });
    }
  }
  return { routes, wins };
}

const racks = [0, 1, 2].map(scan);
const lengths = racks.map(r => r.wins.length);
assert.deepEqual(lengths, [66, 196, 257]);
const matches = Math.max(...lengths);
console.error(attempts, 'aims', ticks, 'ticks', lengths, 'winning angles per rack');

function pointer(index, angle) {
  const { x, y, z } = evaluator.layout('main.rg#start', index);
  const a = angle * Math.PI / 180;
  const view = initial.scene.view;
  const basis = graphics.cameraBasis(view);
  const offset = delta([x + 0.56 * Math.cos(a), y, z + 0.56 * Math.sin(a)], view.eye);
  // Match the five decimal places that the player saves to a recording.
  return {
    x: +(0.5 + dot(basis.right, offset) / (view.size * 16 / 9)).toFixed(5),
    y: +(0.5 - dot(basis.up, offset) / view.size).toFixed(5), phase: 'press',
  };
}

function direct(choices) {
  const commands = choices.flatMap(({ angle }, index) => [
    { ticks: 1, keys: ['action'], pointer: pointer(index, angle) }, { ticks: 72, keys: [] },
  ]);
  // Generate the take in memory. Leave sound out of this geometry test.
  const { take } = recordAuthoredGame(value, evaluator, commands);
  const end = take.events.at(-1);
  assert.equal(end.id, 'main.rg#Finish');
  assert.equal(end.fields.points, 3000);
  const rails = take.events.filter(e => e.id === 'main.rg#Bank').map(e => e.fields.rail);
  assert.deepEqual(rails, choices.flatMap(c => c.rails));
  take.scene.assets = core.hydrateTextureMeshes(take.scene.assets, take.textures);
  const editor = core.createEvaluator(program, {
    readTake: () => take, bakeTexture: key => textures.get(key), readMesh: key => meshes.get(key),
  });
  const film = core.timeline(editor.evaluate(target.id));
  assert.equal(film.shots.length, 14);
  assert.equal(core.asNumber(film.duration), 13);
  return film;
}

// The table, inlays and supports are fixed. Use their actual triangles
// for occlusion and the two analytic balls for tangency and framing.
const isStatic = o => o.id !== 'sun' && o.id !== 'moon';
const table = positionRays(graphics.faces)(initial.scene.objects.filter(isStatic));
let samples = 0, sightlines = 0, hits = 0;
const tightest = {};
function inspect(scene, shot, name, frame, angle) {
  const view = scene.view;
  const basis = graphics.cameraBasis(view);
  const fromEye = id => delta(scene.objects.find(o => o.id === id).position, view.eye);
  const ray = fromEye(name);
  const other = fromEye(name === 'moon' ? 'sun' : 'moon');
  const distance = Math.hypot(...ray);
  const unit = ray.map(c => c / distance);
  const along = dot(unit, other);
  const label = `${shot} ${name} at frame ${frame} and ${angle} degrees`;
  if (along > 0 && along < distance) assert.ok(dot(other, other) - along ** 2 >= radius ** 2, label);
  const far = distance - radius;
  assert.equal(table.cast(view.eye, unit, 0.05, far), far, label);
  sightlines++;
  const depth = dot(ray, basis.forward);
  assert.ok(depth > radius);
  const d = depth ** 2 - radius ** 2;
  const height = 2 * Math.tan(view.size * Math.PI / 360);
  const extent = p => (Math.abs(p) * depth + radius * Math.sqrt(d + p * p)) / d;
  const margin = 0.5 - Math.max(extent(dot(basis.up, ray)), extent(dot(basis.right, ray)) * 9 / 16) / height;
  assert.ok(margin > 0.02, label + ' margin ' + margin);
  if (!tightest[shot] || tightest[shot].margin > margin) tightest[shot] = { name, margin, angle, frame };
}

for (let i = 0; i < matches; i++) {
  const choices = racks.map(({ wins }) => wins[i % wins.length]);
  const film = direct(choices);
  for (const [k, shot] of film.shots.entries()) {
    const rack = k < 3 ? 0 : k < 7 ? 1 : 2;
    // Check the fixed introduction once, then each rack exactly once per aim.
    if ((i && k === 0) || i >= lengths[rack]) continue;
    const { angle } = choices[rack];
    const from = core.asNumber(shot.start) * 24, to = core.asNumber(shot.end) * 24;
    const pair = ['meet', 'sundog', 'eclipse', 'meridian', 'cross', 'dusk'].includes(shot.name);
    for (let sub = from * 2; sub <= to * 2; sub++) {
      // Half frames plus the final 1/10000 of a frame before each cut.
      const frame = Math.min(to - 0.0001, sub / 2);
      const scene = film.sample(core.fraction(BigInt(Math.round(frame * 10000)), 240000n));
      samples++;
      inspect(scene, shot.name, 'moon', frame, angle);
      if (pair) inspect(scene, shot.name, 'sun', frame, angle);
      if ([66, 150, 264].includes(frame)) {
        const balls = scene.objects.filter(o => !isStatic(o));
        const gap = Math.hypot(...delta(balls[0].position, balls[1].position)) - 2 * radius;
        assert.ok(Math.abs(gap) < 1e-6, `${angle} degrees, gap ${gap}`);
        hits++;
      }
    }
  }
  if (i % 32 === 0) console.error(i + 1, 'of', matches, 'games checked');
}
assert.equal(hits, lengths.reduce((a, b) => a + b));
assert.equal(samples, 119140);
console.log(JSON.stringify({
  attempts, ticks, matches, hits, samples, sightlines, routes: racks.map(r => r.routes), tightest,
}, null, 2));
