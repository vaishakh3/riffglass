import assert from 'node:assert/strict';
import test from 'node:test';
import { compile } from '../src/compiler.mjs';
import { core } from '../src/project.mjs';

function evaluator(source) {
  const { declarations } = compile('main.rg', () => source);
  // Browser packages receive the same plans through a JSON round-trip.
  return core.createEvaluator(JSON.parse(JSON.stringify([...declarations])));
}

test('a nested whole-list comparison spends the last tick unit at the comparison site', () => {
  const program = evaluator(`fn equal(a: List<List<Int>>, b: List<List<Int>>) -> Bool {
    return a == b
}`);
  const same = (a, b) => program.stepSystem('main.rg#equal', a, b);
  // Three expressions, five outer items and 19,992 inner items, with no
  // shortcut through a shared reference. A tick has exactly 20,000 units.
  const list = extra => Array.from({ length: 5 }, (_, i) => Array(i === 4 ? 3992 + extra : 4000).fill(i));
  assert.equal(same(list(0), list(0)), true);
  assert.throws(() => same(list(1), list(1)), { code: 'RG303', message: 'Evaluation budget exhausted.',
    location: { file: 'main.rg', line: 2, column: 14, length: 2 } });
  const changed = list(1);
  changed[0][0] = 7;
  assert.equal(same(list(1), changed), false);
  assert.equal(same(changed, changed), true);
});

test('nested lambdas preserve list snapshots, named gaps and exact time defaults', () => {
  const program = evaluator(`
    fn delay(n: Int, from: Time = 100ms, shift: Time = from + 200ms) -> Bool {
        return n == 0 || (shift == 0.3s && 1 / n > 0.0)
    }
    fn demo(start: Int) -> List<List<Int>> {
        var items: List<Int> = []
        items = items.append(start)
        let prefix = [0, 1].filter(i => delay(shift = 300ms, n = i) && delay(i))
            .map(i => [i].map(j => items.length() + j))
        let saved = [items]
        items = items.append(start + 1)
        return prefix.concat(saved).append(items)
    }
  `);
  const first = program.layout('main.rg#demo', 9);
  assert.deepEqual(program.layout('main.rg#demo', 5), [[1], [2], [5], [5, 6]]);
  assert.deepEqual(first, [[1], [2], [9], [9, 10]]);
});

test('ordered and forward parents preserve draw order, pose channels and exact detail boundaries', () => {
  const scene = order => evaluator(`
    const origin = point3(0m, 0m, 0m)
    const view = perspective(point3(0m, 0m, 20m), origin)
    const high = box(1m, 1m, 1m)
    const low = box(0.5m, 0.5m, 0.5m)
    const root = group3d("root", origin, scale = 2)
    const hull = object3d("hull", high, origin, "root").withDetail(10m, low)
    const mast = object3d("mast", high, point3(0m, 1m, 0m), "root", pitch = 20deg)
    const dock = object3d("dock", high, point3(1m, 0m, 0m))
    const loose = group3d("loose", origin, "lost")
    const self = group3d("loop", origin, "loop")
    const Shot = scene3d([${order}], view)
  `).evaluate('main.rg#Shot');
  const ordered = scene('root, hull, dock, mast');
  const forward = scene('hull, dock, root, mast');
  assert.deepEqual(forward.nodes.map(n => n.id), ['root', 'hull', 'dock', 'mast']);
  const { objects } = core.sampleScene(ordered, core.zero);
  assert.deepEqual(objects, core.sampleScene(forward, core.zero).objects);
  const [hull, dock, mast] = objects;
  assert.equal(hull.mesh, ordered.nodes[1].detail[0].mesh);
  assert.equal(hull.full, ordered.nodes[1].mesh);
  assert.equal(hull.scale, 2);
  assert.deepEqual(Object.keys(dock), ['id', 'mesh', 'position', 'yaw', 'scale']);
  assert.deepEqual(mast.position, [0, 2, 0]);
  assert.ok(mast.turns.tilt);
  assert.equal(mast.instance.mesh, ordered.nodes[3].mesh);
  const near = { ...ordered.view, eye: [0, 0, 19.999] };
  const close = core.sampleScene(ordered, core.zero, undefined, near).objects[0];
  assert.equal(close.mesh, hull.full);
  assert.equal(Object.hasOwn(close, 'full'), false);
  assert.throws(() => scene('root, root'), { code: 'RG308', message: /Duplicate object/ });
  assert.throws(() => scene('root, loose'), { code: 'RG308', message: /unknown parent/ });
  assert.throws(() => scene('root, self'), { code: 'RG308', message: /parent cycle/ });
});
