// Compare two local box solvers using the first checkout's evaluator and game sources.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [baseline, candidate, mode = 'time'] = process.argv.slice(2);
assert.ok(baseline && candidate && ['time', 'count'].includes(mode),
  'Usage: node --expose-gc benchmarks/box-motion.mjs <baseline root> <candidate root> [time|count]');
if (mode === 'time') assert.ok(global.gc && process.threadCpuUsage, 'Use Node 24.22.3 with --expose-gc');
const source = (root, file) => pathToFileURL(resolve(root, 'src', file + '.mjs'));
const { createCore } = await import(source(baseline, 'core'));
const { loadProject } = await import(source(baseline, 'project'));

// Instrument only the untimed count pass, in memory. Fail if an insertion point changes.
async function solver(root) {
  const url = source(root, 'collision3d');
  if (mode === 'time') return import(url);
  let code = readFileSync(url, 'utf8');
  function count(marker, field) {
    assert.equal(code.split(marker).length, 2, 'Expected exactly one ' + marker);
    code = code.replace(marker, marker + ' counts.' + field + '++;');
  }
  count('function cast(from, delta, low, high, solid) {', 'casts');
  count('const destination = plus(center, remaining);', 'sweeps');
  count(code.includes('const nearby = colliders.map') ?
    'const [low, high] = expanded(collider, extent);' : 'const list = collider.sensor ? sensors : solids;', 'expansions');
  code = 'export const counts = { casts: 0, sweeps: 0, expansions: 0 };\n' + code;
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64') + '#' + url.href);
}

const engines = await Promise.all([baseline, candidate].map(async root => {
  const { createCollision3d, counts } = await solver(root);
  return { core: createCore(createCollision3d), createCollision3d, counts };
}));

// Each segment gives a tick count and the keys held for that interval.
const routes = [
  ['Warren', 'warren', 'LanternFound', [
    [105, 'down'], [20, 'right+down'], [151, 'right'], [19, 'right+down'], [33, 'down'], [19, 'right+down'],
    [33, 'right'], [20, 'right+up'], [150, 'up'], [19, 'left+up'], [91, 'left'], [19, 'left+down'],
    [31, 'down'], [18, 'left+down'], [34, 'left'], [19, 'left+up'], [35, 'up'],
  ]],
  ['Ridge', 'ridge', 'BeaconReached', [[150, 'right'], [130, 'right+action']]],
  ['CrateYard', 'crates', 'CrateDelivered', [[20, 'action'], [300, 'right']]],
  ['BurrowRun', 'burrow', null, Array.from({ length: 64 }, (_, i) => [5, ['left', 'up', 'right', 'down'][i % 4]])],
  ['Pile', 'pile', null, [[600, '']]],
];

function game({ core }, name, file) {
  const overlay = new Map([['main.rg', readFileSync(join(baseline, 'docs/examples/' + file + '.rg'), 'utf8')]]);
  const template = join(baseline, 'templates', name === 'Warren' ? 'stage' : 'game');
  const { value, language } = loadProject(template, new Map(), { overlay }).game(name);
  const evaluator = core.createEvaluator(JSON.parse(language));
  const compiled = evaluator.evaluate(value.id);
  return () => core.makeAuthoredGame(compiled, evaluator);
}

// Same pile, order, time base and random seed as test/bodies.test.mjs.
function pile({ createCollision3d }) {
  const collision = createCollision3d((code, message) => { throw new Error(code + ' ' + message); });
  const point = (x, y, z) => ({ x, y, z });
  const box = (id, at, size, layer = 1, sensor = false) => collision.box(id, at, size, layer, sensor);
  const world = collision.world([
    box('floor', point(0, -0.5, 0), point(50, 0.5, 50)),
    box('goal', point(0, 2, 0), point(3, 0.2, 3), 2, true),
    box('west', point(-4.5, 5, 0), point(0.5, 6, 5)), box('east', point(4.5, 5, 0), point(0.5, 6, 5)),
    box('north', point(0, 5, -4.5), point(5, 6, 0.5)), box('south', point(0, 5, 4.5), point(5, 6, 0.5)),
  ]);
  let seed = 7;
  const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
  const initial = Array.from({ length: 64 }, (_, i) => {
    const at = point((i % 4 - 1.5) * 1.6, 1 + Math.floor(i / 16) * 2.4, (Math.floor(i / 4) % 4 - 1.5) * 1.6);
    const speed = point(random() * 6 - 3, random() * 2, random() * 6 - 3);
    const bounce = random() * 0.8, mass = 0.5 + random() * 4;
    const half = point(0.2 + random() * 0.3, 0.2 + random() * 0.3, 0.2 + random() * 0.3);
    return collision.body('b' + i, at, half, speed, mass, bounce, 0.5);
  });
  return () => {
    let bodies = initial;
    return { step() { return bodies = collision.simulate(world, bodies, 1 / 60, 9.81, 65535); } };
  };
}

const serialize = value => JSON.stringify(value, (_, v) => typeof v === 'bigint' ? String(v) + 'n' : v);

function verify(starts, inputs, event) {
  const worlds = starts.map(start => start());
  const hash = createHash('sha256'), events = [];
  for (const input of inputs) {
    const [left, right] = worlds.map(world => world.step(input));
    assert.deepStrictEqual(left, right);
    hash.update(serialize(left));
    if (event) events.push(...left.events.map(e => e.id));
  }
  if (event) assert.deepEqual(events, ['main.rg#' + event]);
  return hash.digest('hex');
}

function run(start, inputs) {
  global.gc();
  const world = start();
  let last;
  const begin = process.threadCpuUsage();
  for (const input of inputs) last = world.step(input);
  const { user, system } = process.threadCpuUsage(begin);
  return [(user + system) / 1000, serialize(last)];
}

function median(values) {
  const sorted = values.toSorted((x, y) => x - y);
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
}

const pairs = 6;
console.log(JSON.stringify({ node: process.version, v8: process.versions.v8, cpu: cpus()[0].model, flags: process.execArgv, mode }));
for (const [name, file, event, commands] of routes) {
  const inputs = commands.flatMap(([ticks, keys]) => Array(ticks).fill(Object.fromEntries(
    keys.split('+').filter(Boolean).map(key => [key, true]))));
  const starts = engines.map(engine => name === 'Pile' ? pile(engine) : game(engine, name, file));
  const sha256 = verify(starts, inputs, event);
  const row = { name, ticks: inputs.length, sha256 };
  if (mode === 'count') {
    console.log(JSON.stringify({ ...row, counts: engines.map(e => e.counts) }));
    for (const { counts } of engines) for (const key of Object.keys(counts)) counts[key] = 0;
    continue;
  }
  const ms = [];
  for (let i = -4; i < pairs; i++) {
    const trial = [];
    for (const index of i % 2 ? [1, 0] : [0, 1]) trial[index] = run(starts[index], inputs);
    assert.equal(trial[0][1], trial[1][1]);
    if (i >= 0) ms.push(trial.map(([cost]) => cost));
  }
  const ratios = ms.map(([a, b]) => b / a);
  console.log(JSON.stringify({
    ...row, ms, medianMs: [0, 1].map(i => median(ms.map(pair => pair[i]))),
    ratio: median(ratios), wins: ratios.filter(r => r < 1).length, rss: process.resourceUsage().maxRSS,
  }));
}
