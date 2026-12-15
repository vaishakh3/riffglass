import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { loadProject } from '../src/project.mjs';
import { installPackages } from '../src/packages.mjs';
import { initializeProject } from '../src/templates.mjs';

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'preview-plan-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  initializeProject(root, 'asset');
  const save = (file, data) => writeFileSync(join(root, file), data);
  return { root, save };
}

function gallery(t) {
  const { root, save } = setup(t);
  const mesh = color => {
    save('main.rg', 'const Tile = box(1m, 1m, 0.1m).paint("' + color + '")\nexport Tile to "tile.glb"\n');
    return openProject(root).modelGlb('Tile');
  };
  const first = mesh('#bb3300'), second = mesh('#0033bb');
  assert.equal(first.length, second.length);
  save('one.glb', first);
  save('two.glb', second);
  const source = `input One: Mesh = meshFile("one.glb")
input Two: Mesh = meshFile("two.glb")
const alternate: Bool = control(false, label = "Alternate panel")
fn panel() -> Mesh {
    if alternate { return Two }
    return One
}
const Display = panel()
export Display to "display.glb"
export Two to "spare.glb"
`;
  save('main.rg', source);
  const project = openProject(root);
  const preview = (views = ['front']) => project.previewControl('Display', 'Turn on alternate panel',
    { compare: true, size: '80x80', views });
  return { root, save, source, first, second, project, preview };
}

// Run a callback after planning but before reading the view. Keep the
// requested view identical for both sheets, even for nested calls.
function between(callback) {
  let sheet = 0;
  const views = ['front'];
  views.map = function(fn) {
    callback(++sheet);
    return Array.prototype.map.call(this, fn);
  };
  return views;
}

test('an inspection tracks saved-only assets, even across nested previews and an evaluation error', t => {
  const { save, first, second, preview, project } = gallery(t);
  const before = preview();
  assert.equal(before.status, 'proposed');
  assert.ok(before.comparison.changedPixels[0] > 0);
  const nested = between(sheet => {
    if (sheet !== 2) return;
    assert.deepEqual(preview(), before);
    assert.throws(() => preview(['bad']), { code: 'RG405' });
    save('one.glb', second);
  });
  assert.throws(() => preview(nested), { code: 'RG411' });
  // A change made before the next evaluation is a new input. Re-read it.
  assert.deepEqual(preview().comparison.changedPixels, [0]);
  save('one.glb', Buffer.from('bad input'));
  assert.equal(project.previewControl('Display', 'Turn on alternate panel', { views: ['front'] }).status, 'proposed');
  assert.throws(() => preview(), { code: 'RG443' });
  save('one.glb', first);
  assert.deepEqual(preview(), before);
});

test('recheck source between sheets even if it would be restored before the end', t => {
  const { root, preview, save, source } = gallery(t);
  const switched = source.replace('Alternate panel', 'Alternate title');
  assert.equal(switched.length, source.length);
  assert.throws(() => preview(between(sheet => save('main.rg', sheet === 1 ? switched : source))), { code: 'RG411' });
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), switched);
});

test('plan observations stay local during a nested plan, retaining the project observer', t => {
  const { root } = gallery(t);
  const global = [], outer = [], inner = [];
  const project = loadProject(root, new Map(), { observeRead: path => global.push(path) });
  global.length = 0;
  const display = project.target('Display');
  const plan = project.plan(display, file => {
    outer.push(file);
    project.plan(project.target('Two'), path => inner.push(path));
  });
  assert.deepEqual(global, ['one.glb', 'two.glb']);
  assert.deepEqual(outer, ['one.glb']);
  assert.deepEqual(inner, ['two.glb']);
  assert.deepEqual(Object.keys(plan.inputs), ['one.glb']);
  assert.equal(project.plan(display).fingerprint, plan.fingerprint);
  assert.deepEqual(outer, ['one.glb']);
});

test('shortening a control still enforces the source budget on the saved project', t => {
  const { root, save } = setup(t);
  const names = Array.from({ length: 17 }, (_, i) => 'pad' + i + '.rg');
  const main = names.map(name => 'use "' + name + '"\n').join('') +
    'const blocks: Int = control(1000, min = 1, max = 1000, step = 1)\n' +
    'const Block = box(0.1m + blocks * 0.001m, 1m, 1m)\nexport Block to "block.glb"\n';
  save('main.rg', main);
  let left = 4 * 1024 * 1024 + 1 - Buffer.byteLength(main);
  for (const name of names) {
    const size = Math.min(256000, left);
    save(name, '//'.padEnd(size, 'x'));
    left -= size;
  }
  assert.equal(left, 0);
  const options = { size: '64x64', views: ['front'] };
  const project = openProject(root);
  assert.equal(project.previewControl('Block', 'Set blocks to 1', options).status, 'proposed');
  assert.throws(() => project.previewControl('Block', 'Set blocks to 1', { ...options, compare: true }),
    { code: 'RG401', message: /compilation byte limit/ });
});

test('preserve locked control permissions and recheck loaded package archives', t => {
  const { root, save } = setup(t);
  save('riffglass.json', JSON.stringify({ format: 1, entry: 'main.rg', dependencies: { kit: 'kit.rgpack' } }));
  save('main.rg', `use "@kit"
const height: Length = control(1m, min = 0.5m, max = 2m, step = 0.5m)
const Card = box(1m, height, 0.1m).paint(tint)
export Card to "card.glb"
`);
  const packed = JSON.stringify({
    format: 'riffglass.package/1', name: 'kit', version: '1.0.0', entry: 'lib.rg', license: 'MIT',
    files: { 'lib.rg': 'pub const tint: String = control("#bb3300", label = "Tint")\n' },
  });
  save('kit.rgpack', packed);
  const { dependencies: [kit] } = installPackages(root);
  const project = openProject(root);
  const sheet = project.controlSheet('Card');
  const locked = { sheetRevision: sheet.sheetRevision, selection: ['@kit/lib.rg#tint', '#0033bb'] };
  const options = { views: ['front'], size: '64x64', compare: true };
  const decline = project.previewControl('Card', locked, options);
  assert.equal(decline.status, 'declined');
  assert.match(decline.reason, /locked/);
  const request = 'Set height to 2m';
  const result = project.previewControl('Card', request, options);
  assert.equal(result.status, 'proposed');
  const path = 'packages/objects/' + kit.sha256 + '/package.rgpack';
  save(path, packed.replace('bb3300', '0033bb'));
  assert.throws(() => project.previewControl('Card', request, options), { code: 'RG411' });
  save(path, packed);
  assert.deepEqual(project.previewControl('Card', request, options), result);
});
