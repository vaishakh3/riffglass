import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkSource, composeModel, formatSource, openProject } from 'riffglass';
import { projectService } from '../src/mcp/project-service.mjs';
import { core, hash, loadProject } from '../src/project.mjs';
import { recipe, recipeNames } from '../src/recipes.mjs';
import { compactReference, referenceText } from '../src/reference.mjs';
import { initializeProject } from '../src/templates.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const desk = JSON.parse(readFileSync(new URL('../docs/examples/desk.json', import.meta.url)));
const prop = (recipe, args) => ({ id: 'item', recipe, at: [0, 0, 0], ...(args && { args }) });
const one = part => composeModel({ parts: [part] });
function start(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-recipes-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  return { root, file: join(root, 'main.rg') };
}

test('every standalone recipe has the geometry, shading, names and motion of its imported asset', t => {
  const { root, file } = start(t);
  cpSync(new URL('../docs/examples/workshop/lib/', import.meta.url), join(root, 'library'), { recursive: true });
  const model = () => {
    const project = loadProject(root);
    return project.plan(project.target('Model')).value;
  };
  assert.deepEqual(new Set(recipeNames), new Set([
    'ArcLamp', 'DeskFan', 'DeskPlant', 'FlatFile', 'Sketchbook', 'CedarPencil', 'PencilCup',
  ]));
  for (const name of recipeNames) {
    const source = one(prop(name));
    assert.equal(source, formatSource(source));
    assert.deepEqual(checkSource(source), []);
    assert.doesNotMatch(source, /^(?:use|input) |\b(?:bakeSurface|withArcLight|ash)\(/m);
    for (const other of recipeNames) {
      if (name !== other) assert.ok(!source.includes('asset ' + other + '('));
    }
    const { id, params } = recipe(name);
    const module = id.split('#')[0];
    writeFileSync(file, `use "library/${module}"\nconst Model = ${name}().namespaceParts("item").at(0m, 0m, 0m)\nexport Model to "model.glb"\n`);
    const glb = () => hash(openProject(root).modelGlb('Model'));
    const expected = glb();
    const original = model();
    writeFileSync(file, source);
    const generated = model();
    assert.equal(core.triangleCount(generated), core.triangleCount(original));
    assert.deepEqual(generated.map(p => p.key), original.map(p => p.key));
    assert.ok(generated.every(p => p.key.startsWith('item/')));
    assert.equal(glb(), expected, name);
    for (const index of [0, 1]) {
      const settings = Object.fromEntries(params.map(param => [param.name, param.bounds?.[index] ??
        (param.type === 'Bool' ? Boolean(index) : '#d95e2c')]));
      writeFileSync(file, one(prop(name, settings)));
      const parts = model();
      assert.ok(core.triangleCount(parts) > 0);
      assert.ok(parts.every(p => p.key.startsWith('item/')));
    }
  }
});

test('a desk plant preserves its original glaze unless the plan requests an editable pot color', t => {
  const { root, file } = start(t);
  const defaults = one(prop('DeskPlant'));
  assert.doesNotMatch(defaults, /cfg_item_pot/);
  assert.match(defaults, /cfg_item_fine: Bool = control\(true\)/);
  const guide = referenceText(compactReference('DeskPlant'));
  const example = JSON.parse(guide.split('\n')[1]).parts[0];
  const { preset } = recipe('DeskPlant').params.find(p => p.name === 'pot');
  assert.deepEqual(example.args, { pot: preset });
  assert.match(preset, /^#[0-9a-f]{6}$/i);
  const plant = pot => one(prop('DeskPlant', { fine: false, pot }));
  const source = plant(preset);
  assert.equal(source, formatSource(source));
  writeFileSync(file, source);
  const service = projectService(root);
  const glaze = service.inspect('Model').controls.find(c => c.label === 'cfg_item_pot');
  assert.equal(glaze.value, preset);
  assert.equal(glaze.format, 'hex6');
  const edit = { target: 'Model', id: glaze.id, expectedSha256: glaze.sha256, apply: true };
  assert.throws(() => service.editControl({ ...edit, value: '' }), { code: 'RG429' });
  service.editControl({ ...edit, value: '#e88820' });
  assert.equal(readFileSync(file, 'utf8'), plant('#e88820'));
  const result = openProject(root).mesh('Model');
  assert.equal(result.groups.find(g => g.part === 'item/pot').color, '#e88820');
  assert.equal(result.groups.find(g => g.part === 'item/rings').color, '#ffefc9');
});

test('composition deduplicates reachable declarations and keeps measured contact and stable repeated names', t => {
  const { root, file } = start(t);
  const source = composeModel(desk);
  const base = new URL('../docs/benchmarks/demos/desk/', import.meta.url);
  const proof = JSON.parse(readFileSync(new URL('verification.json', base)));
  assert.equal(hash(source), proof.source.sha256);
  assert.equal(hash(readFileSync(new URL('Desk.mp4', base))), proof.delivery.sha256);
  assert.equal(proof.delivery.video.frames, 96);
  assert.equal(proof.delivery.video.rate, '24');
  assert.ok(proof.delivery.comparison.digestInManifest);
  assert.ok(proof.delivery.comparison.meanSSIM > 0.99);
  assert.deepEqual(proof.delivery.warnings, []);
  assert.equal(source, formatSource(source));
  assert.equal(source, composeModel(structuredClone(desk)));
  assert.equal(source.match(/fn enamel\(/g).length, 1);
  assert.equal(source.match(/fn pencil\(/g).length, 1);
  assert.doesNotMatch(source, /^use |^input /m);
  writeFileSync(file, source);
  const project = openProject(root), mesh = project.mesh('Model');
  const names = new Set(mesh.groups.map(p => p.part));
  assert.equal(names.size, 87);
  for (const key of ['file/drawer3/front', 'cup/pencil2/lead', 'book/stamp', 'copy1/pencil/body', 'copy2/pencil/lead']) {
    assert.ok(names.has(key), key);
  }
  assert.equal(mesh.groups.reduce((sum, group) => sum + group.indices.length / 3, 0), 23316);
  const y = prefix => mesh.groups.filter(g => g.part.startsWith(prefix))
    .flatMap(g => Array.from(g.indices, i => mesh.positions[i * 3 + 1]));
  const top = Math.max(...y('file/'));
  assert.ok(Math.abs(top - Math.min(...y('book/'))) < 1e-6);
  assert.ok(Math.abs(Math.min(...y('copy2/pencil/'))) < 1e-6);
  const controls = projectService(root).inspect('Film').controls;
  assert.equal(controls.length, 37);
  assert.ok(controls.some(c => c.label === 'cfg_lamp_tilt' && c.unit === 'deg' && c.value === -24));
  assert.ok(controls.some(c => c.label === 'cfg_cup_seed' && c.type === 'Int' && c.value === 48));
});

test('MCP plan preview and a later single-control edit remain revision-checked', t => {
  const { root, file } = start(t);
  const service = projectService(root), original = readFileSync(file, 'utf8');
  const lamp = prop('ArcLamp', { tilt: -24, fine: false });
  const input = { mode: 'plan', path: 'main.rg', text: JSON.stringify({ parts: [lamp] }),
    expectedSha256: hash(original), target: 'Film', frame: 6 };
  const { details, bytes } = service.patch(input);
  assert.equal(details.frames, 48);
  assert.equal(bytes.readUInt32BE(0), 0x89504e47);
  const save = { ...input, previewFingerprint: details.fingerprint };
  assert.throws(() => service.patch({ ...save, text: save.text.replace('-24', '-8') }, true), { code: 'RG426' });
  assert.equal(readFileSync(file, 'utf8'), original);
  assert.ok(service.patch(save, true).details.applied);
  assert.equal(readFileSync(file, 'utf8'), one(lamp));
  assert.throws(() => service.patch(save, true), { code: 'RG411' });
  const control = service.inspect('Model').controls.find(c => c.label === 'cfg_item_tilt');
  const change = { id: control.id, target: 'Model', expectedSha256: control.sha256, apply: true, value: 8 };
  assert.throws(() => service.editControl({ ...change, value: 31 }), { code: 'RG429' });
  service.editControl(change);
  assert.equal(readFileSync(file, 'utf8'), one(prop('ArcLamp', { tilt: 8, fine: false })));
  assert.throws(() => service.editControl(change), { code: 'RG411' });
});

test('catalogue lookup needs no project and accepts only typed bounded input', t => {
  const { root } = start(t);
  const guide = referenceText(compactReference('recipes'));
  assert.ok(Buffer.byteLength(guide) < 2000);
  assert.match(referenceText(compactReference('plan')), /recipes/);
  for (const name of recipeNames) {
    const entry = referenceText(compactReference(name.toLowerCase()));
    assert.ok(guide.includes(entry.split('\n').at(-1)));
    assert.deepEqual(checkSource(composeModel(JSON.parse(entry.split('\n')[1]))), []);
  }
  const run = (args, input) => {
    const proc = spawnSync(process.execPath, [cli, ...args], { cwd: root, input, encoding: 'utf8' });
    assert.equal(proc.status, 0, proc.stderr);
    return proc.stdout;
  };
  const before = readdirSync(root);
  assert.equal(run(['reference', 'recipes']).trimEnd(), guide);
  assert.equal(run(['compose', '-'], JSON.stringify(desk)), composeModel(desk));
  assert.deepEqual(readdirSync(root), before);

  const reject = (part, path = '') => assert.throws(() => one(part),
    e => e.code === 'RG446' && e.context.parameter === 'parts[0]' + path);
  for (const path of ['../file.rg', 'constructor', 'toString', '__proto__', 'ArcLamp()', 1, ['FlatFile']]) {
    reject(prop(path), '.recipe');
  }
  for (const extra of [{ shape: 'box' }, { color: '#060606' }, { size: [1] }, { roughness: 0.1 }, { file: '../lib.rg' }]) {
    reject({ ...prop('ArcLamp'), ...extra });
  }
  for (const args of [null, 4, [], { wear: 1 }, Object.create({ x: 1 }), JSON.parse('{"__proto__":null}')]) {
    reject({ ...prop('PencilCup'), args }, '.args');
  }
  reject(prop('DeskFan', { spin: 240 }), '.args');
  reject(prop('DeskPlant', { color: '#123456' }), '.args');
  for (const [name, field, arg] of [
    ['ArcLamp', 'tilt', 31], ['ArcLamp', 'glow', null], ['ArcLamp', 'color', '#ffffff")'],
    ['DeskFan', 'blades', 4.25], ['DeskFan', 'blades', 2], ['DeskFan', 'blades', 7],
    ['DeskFan', 'height', 0.197], ['DeskFan', 'tilt', 9], ['DeskFan', 'phase', -361],
    ['DeskFan', 'vane', 'red'], ['DeskFan', 'fine', 0],
    ['DeskPlant', 'pot', ''], ['DeskPlant', 'pot', null], ['DeskPlant', 'pot', '#123'], ['DeskPlant', 'fine', 'false'],
    ['Sketchbook', 'fine', 'true'], ['Sketchbook', 'width', 0.095], ['CedarPencil', 'length', Infinity],
    ['FlatFile', 'open', -0.3], ['FlatFile', 'drawers', 1.5], ['PencilCup', 'seed', 2 ** 31],
    ['PencilCup', 'count', 11], ['PencilCup', 'height', 0.1050002], ['PencilCup', 'grouped', 1],
  ]) reject(prop(name, { [field]: arg }), '.args.' + field);
  reject({ ...prop('PencilCup'), row: { count: 25 } }, '.row.count');
});
