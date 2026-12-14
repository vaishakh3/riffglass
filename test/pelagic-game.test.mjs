import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';

const example = file => readFileSync(new URL('../docs/examples/pelagic/' + file, import.meta.url), 'utf8');
const { declarations } = compile('song.rg', file => example(file) + (file === 'song.rg' ? '\nconst initialSchool = depart()' : ''));
const runtime = core.createEvaluator([...declarations]);
const start = () => runtime.evaluate('song.rg#initialSchool');
const step = (state, axisX, axisY, action, emit = () => {}) =>
  runtime.stepSystem('song.rg#swim', state, { axisX, axisY, action, tick: state.tick + 1 }, emit);

test('the scripted swim joins three companions, reaches the arch once and coasts to the title', () => {
  const { commands } = JSON.parse(example('call.json'));
  let s = start();
  const events = [];
  for (const { ticks, keys } of commands) {
    const down = name => Number(keys.includes(name));
    for (let i = 0; i < ticks; i++) {
      s = step(s, down('right') - down('left'), down('up') - down('down'), keys.includes('action'),
        (name, values, sound) => { if (!sound) events.push([s.tick + 1, name, ...values]); });
      assert.equal(s.count, s.young.filter(ray => ray.heart === 18).length);
      assert.ok(s.young.every(ray => ray.heart >= 0 && ray.heart <= 18));
    }
  }
  assert.equal(s.tick, 486);
  assert.equal(s.finish, 379);
  assert.equal(events.length, 7);
  assert.deepEqual(events.filter(e => e[1] !== 'song.rg#Call'), [
    [60, 'song.rg#Joined', 0, 1], [158, 'song.rg#Joined', 1, 2],
    [284, 'song.rg#Joined', 2, 3], [379, 'song.rg#Home', 379 / 30],
  ]);
  assert.equal(s.tick - s.finish, 107);
  assert.ok(s.speed < 0.6);
  // Input after the finish cannot change the ending nor retrigger the call.
  assert.deepEqual(step(s, 1, 1, true, () => assert.fail('unexpected event')), step(s, 0, 0, false));
});

test('a partial stick turn, depth limits, and the current at the rim work without calling', () => {
  const first = start();
  const stick = step(first, -0.33, 0.4, false);
  assert.ok(stick.guide.yaw > 0 && stick.guide.pitch > 0);
  assert.ok(stick.guide.yaw < step(first, -1, 0, false).guide.yaw);
  assert.ok(stick.guide.pitch < step(first, 0, 1, false).guide.pitch);
  let s = first, max = -Infinity, min = Infinity, far = 0;
  for (let i = 0; i < 610; i++) {
    s = step(s, 0, i < 160 ? 1 : -1, false);
    const { x, y, z } = s.guide.at;
    min = Math.min(min, y);
    max = Math.max(max, y);
    far = Math.max(far, Math.hypot(x, z));
  }
  assert.ok(far > 15 && far <= 16.660001);
  assert.ok(min < -1.8 && min >= -1.91);
  assert.ok(max > 4.45 && max <= 4.58);
  assert.equal(s.finish, -1);
  assert.equal(s.count, 0);
});

// Steer with only the same quantized buttons that a player can press.
// Re-evaluate the bearing every seven game ticks, allowing for rudder lag.
test('all six approach orders are playable, including a high first call and a low final call', () => {
  const degrees = 180 / Math.PI;
  for (const order of ['012', '021', '102', '120', '201', '210']) {
    let s = start();
    let joined = '';
    while (s.tick < 630 && s.finish < 0) {
      const { guide: { at, yaw, pitch }, turn, count } = s;
      const goal = s.young[Number(order[count])]?.at ?? { x: 0, y: 0.78, z: -17.73 };
      const x = goal.x - at.x, y = goal.y - at.y, z = goal.z - at.z;
      const angle = (Math.atan2(-x, -z) * degrees - yaw - turn * 11.37 + 900) % 360 - 180;
      const rise = Math.atan2(y, Math.hypot(x, z)) * degrees - pitch * 0.55;
      const action = count < 3 && Math.hypot(x, y, z) < 4.48;
      for (let i = 0; i < 7; i++) {
        s = step(s, Math.abs(angle) > 11 ? -Math.sign(angle) : 0, Math.abs(rise) > 8 ? Math.sign(rise) : 0, action,
          (id, values) => { if (id === 'song.rg#Joined') joined += values[0]; });
      }
    }
    assert.equal(joined, order);
    assert.ok(s.finish > 0 && s.finish < 540, order);
  }
});
