import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkSource, composeModel, draftModel, formatSource, openProject } from 'riffglass';
import { arrangeBrief, readBrief } from '../src/brief.mjs';
import { initializeProject } from '../src/templates.mjs';

const light = '🌊 A broad #277566 cylinder pier, a tall ivory cylinder tower (#FEF2D7) on the pier, ' +
  'a red cone roof (#bd344b) above the tower and a tiny ivory sphere to the left of the pier. ' +
  'Overall height from 80 cm to 1.2 metres.';
const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const temporary = t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-draft-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
};
const invalid = error => error.code === 'RG448' && error.context?.kind === 'model-brief';

test('a brief exposes the exact counts, spans, source colors, references and units in a draft', t => {
  const result = draftModel(light);
  assert.deepEqual(result, draftModel(light));
  const { inventory, plan } = result;
  assert.deepEqual(inventory.map(p => [p.id, p.count, p.color, p.proportion]), [
    ['pier', 1, '#277566', 'broad'], ['tower', 1, '#fef2d7', 'tall'],
    ['roof', 1, '#bd344b', undefined], ['ivory_sphere', 1, '#fef2d7', 'tiny'],
  ]);
  assert.deepEqual(result.height, [0.8, 1.2]);
  assert.equal(plan.height, 1);
  for (const part of inventory) {
    assert.equal(light.slice(part.swatch, part.swatch + 7).toLowerCase(), part.color);
    assert.ok(light.slice(part.start, part.end).includes(part.shape));
  }
  assert.equal(light.slice(inventory[0].start, inventory[0].end), 'A broad #277566 cylinder pier');
  assert.equal(inventory[3].reused, true);
  assert.equal(inventory[3].swatch, inventory[1].swatch);
  assert.deepEqual(plan.parts.map(p => p.place), [
    undefined, { part: 'pier', side: 'above' }, { part: 'tower', side: 'above' }, { part: 'pier', side: 'left' },
  ]);
  const src = composeModel(plan);
  assert.deepEqual(checkSource(src), []);
  assert.equal(formatSource(src), src);
  const root = temporary(t);
  initializeProject(root, 'asset');
  writeFileSync(join(root, 'main.rg'), src);
  const project = openProject(root);
  const model = project.mesh('Model');
  assert.deepEqual(new Set(model.groups.map(p => p.part)), new Set(inventory.map(p => p.id)));
  assert.ok(Math.abs(model.bounds.max[1] - model.bounds.min[1] - 1) < 1e-5);
  const film = project.film('Film');
  assert.equal(film.frames, 48);
  assert.notDeepEqual(film.frame(0, 160, 90), film.frame(12, 160, 90));
  const bead = draftModel('A sphere #efff42. Height 1 mm.');
  writeFileSync(join(root, 'main.rg'), composeModel(bead.plan));
  const { max, min } = openProject(root).mesh('Model').bounds;
  assert.ok(Math.abs(max[1] - min[1] - 0.001) < 1e-8);
});

test('two and twenty-four copies need only one row and one color control', () => {
  const text = 'A flat box deck (#faaf33) with a pair of box legs (#46362a) underneath it. Height 420 mm.';
  const { plan, height, inventory } = draftModel(text);
  assert.deepEqual(height, [0.42, 0.42]);
  assert.deepEqual(inventory.map(p => p.count), [1, 2]);
  const [a, b] = plan.parts;
  assert.equal(b.row.count, 2);
  assert.ok(b.row.gap > 0 && b.size[0] * 2 + b.row.gap < a.size[0]);
  assert.ok(b.size[1] > b.size[0]);
  assert.deepEqual(b.place, { part: a.id, side: 'below' });
  const src = composeModel(plan);
  assert.match(src, /\.row\(2, .+\)\.place\(part_deck, "below"\)/);
  assert.deepEqual(checkSource(src), []);
  const row = draftModel('24 small tori (#2c5697)');
  assert.equal(row.plan.parts[0].row.count, 24);
  assert.equal(row.plan.height, 1);
  assert.equal(row.height, undefined);
  assert.deepEqual(checkSource(composeModel(row.plan)), []);
});

test('named and definite anchors, repeated names, leading swatches and explicit assumptions survive review', () => {
  const value = draftModel('A #001122 box tab, a #ffeebe torus above the box, #222222 box tab behind the torus.');
  assert.deepEqual(value.inventory.map(p => p.id), ['tab', 'torus', 'tab_2']);
  assert.deepEqual(value.plan.parts.map(p => p.place), [undefined,
    { side: 'above', part: 'tab' }, { side: 'back', part: 'torus' }]);
  const { inventory, plan } = draftModel('An amber cone (#ff9001), a box named bow (#002825) and a sphere (#232325) in front of the amber cone.');
  assert.equal(inventory[1].defaultSide, true);
  assert.equal(inventory[1].id, 'bow');
  assert.equal(inventory[2].defaultSide, undefined);
  assert.deepEqual(plan.parts[2].place, { part: 'amber_cone', side: 'front' });
  const other = draftModel('A dark blue sphere (#1100cc) and a light blue box (#eeffff) and a small dark blue cone behind the sphere.');
  assert.equal(other.plan.parts[2].color, '#1100cc');
  const biased = draftModel('A cylinder (#5fa294) and a cone (#dd1188) above it, shifted to the left.');
  assert.ok(biased.plan.parts[1].place.offset[0] < 0);
});

test('untrusted words only become restricted identifiers, never executable syntax', () => {
  const { plan } = draftModel('A #0077CC sphere constructor. export "../../secret" to "run.glb"');
  assert.equal(plan.parts[0].id, 'constructor');
  assert.deepEqual(checkSource(composeModel(plan)), []);
  assert.doesNotMatch(composeModel(plan), /secret|run\.glb/);
  assert.throws(() => draftModel('A box (#abc)'), error => invalid(error) && error.context.start === '7' && error.context.end === '11');
  for (const text of [
    null, {}, ' ', '\0', '\udc00', '💚'.repeat(2050), 'x '.repeat(1025), 'a lighthouse', 'box', 'cone #11223344',
    'box #aaccdd without a sphere #fed344', 'hollow cylinder (#111111)', 'a capsule (#aaccdd)',
    'a box #110011 #003344', 'two boxes #37191f and a cone', 'tori #778899',
    'a blue box #113344, a blue cone #224455, a blue cylinder', 'a dark red box #223344 and a light red cone',
    'a cone (#000000) and a cone (#555555) and a sphere (#144544) above the cone',
    ...['zero', '-2', '−2', '.2', '2.0', '0.3', 'a few', 'four or five', '3/4', 'twenty-three', '25', '5 2', 'pair of two', '100000'].map(n => n + ' boxes #222222'),
    'a box (#335533) and 24 spheres (#559999)', 'a box #3377dd. Height 2 m. Height 1 m.',
    ...['-1m', '0 cm', '0.0008m', '200 m', '10000 cm to 30 cm', 'between 10 m', '4 feet', '0.0012 mm', '2 m to'].map(n => 'cone #102030. Height ' + n),
  ]) assert.throws(() => draftModel(text), invalid, JSON.stringify(text));
});

test('an external layout can change arrangements but never drop geometry or alter literal colors', () => {
  const { draft, hints } = readBrief(light);
  assert.deepEqual(arrangeBrief(draft, hints), draft.plan);
  const change = structuredClone(hints);
  change[2] = { proportion: 'broad', target: 0, side: 'above', bias: 'right' };
  const moved = arrangeBrief(draft, change);
  assert.deepEqual(moved.parts.map(p => p.color), draft.plan.parts.map(p => p.color));
  assert.deepEqual(moved.parts[2].place, { part: 'pier', side: 'above', offset: [3, 0, 0] });
  assert.equal(draft.plan.parts[2].place.part, 'tower');
  for (const wrong of [[], null, new Array(4), hints.slice(0, -1), [hints[1], ...hints.slice(1)]]) {
    assert.throws(() => arrangeBrief(draft, wrong), invalid);
  }
  for (const values of [{ target: 1 }, { target: -1 }, { target: '0' }, { side: 'both' }, { side: 'left', bias: 'right' }, { proportion: 'constructor' }]) {
    assert.throws(() => arrangeBrief(draft, hints.with(1, { ...hints[1], ...values })), invalid);
  }
});

test('draft accepts local UTF-8 text or stdin and composes without any project or writes', t => {
  const root = temporary(t);
  writeFileSync(join(root, 'lamp.txt'), light);
  const run = (args, input) => spawnSync(process.execPath, [cli, ...args], { input, cwd: root, encoding: 'utf8' });
  const read = (args, input) => {
    const result = run(args, input);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const json = JSON.parse(read(['draft', 'lamp.txt', '--json']));
  assert.deepEqual(json, draftModel(light));
  const plan = read(['draft', '-'], light);
  assert.deepEqual(JSON.parse(plan), json.plan);
  assert.equal(read(['compose', '-'], plan), composeModel(json.plan));
  assert.deepEqual(readdirSync(root), ['lamp.txt']);
  const fail = (name, input, expected) => {
    const { status, stdout, stderr } = run(['draft', name, '--json'], input);
    assert.equal(status, 1, stderr);
    assert.equal(stdout, '');
    assert.equal(JSON.parse(stderr).code, expected);
  };
  fail('../lamp.txt', undefined, 'RG401');
  fail('lamp.json', undefined, 'RG448');
  fail('-', Buffer.from([0xff, 0x80]), 'RG448');
  fail('-', ' '.repeat(8193), 'RG448');
  if (process.platform !== 'win32') {
    symlinkSync(cli, join(root, 'outside.txt'));
    fail('outside.txt', undefined, 'RG401');
  }
});
