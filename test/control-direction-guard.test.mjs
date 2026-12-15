import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from '../src/api.mjs';
import { initializeProject } from '../src/templates.mjs';

const source = `const spokes: Int = control(7, min = 1, max = 64, step = 1, label = "Spokes")
const pressure: Float = control(0.45, min = 0, max = 1, step = 0.01, label = "Air pressure", aliases = ["Gauge"])
const lamp: Bool = control(true, label = "Lantern")
const hull: String = control("#ba6b41", label = "Mercury", format = "hex6", choices = [choice("Tangerine", "#ff5577")])
const hood: String = control("#2435f8", label = "Shade", format = "hex6", choices = [choice("Mercury", "#55c2ad")])
fn shell(on: Bool) -> Mesh {
    if on { return box(0.1m * spokes, 0.1m, 0.6m).paint(hull) }
    return box(0.6m, 0.1m, 0.6m).paint(hull)
}
const number: Int = control(7, min = 1, max = 64, step = 1, label = "Color level")
const tint: String = control("#010203", format = "hex6", label = "Level")
const Crane = merge([shell(lamp), box(0.2m, 0.1m * pressure, 0.1m).paint(hood), box(0.1m, 0.01m, 0.01m * number).paint(tint)])
const HeliPad = box(1m, 0.3m, 1m).paint(hull)
export Crane to "crane.glb"
export HeliPad to "helipad.glb"
`;

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'direction-guard-'));
  const file = join(root, 'main.rg');
  t.after(() => {
    try { assert.equal(readFileSync(file, 'utf8'), source); }
    finally { rmSync(root, { recursive: true, force: true }); }
  });
  initializeProject(root, 'asset');
  writeFileSync(file, source);
  const project = openProject(root);
  return request => project.proposeControl('Crane', request);
}

test('control proposals preserve ordinary explicit edits and reject direct contradictions', t => {
  const propose = fixture(t);
  for (const [request, name, after] of [
    ['Set Shade to Mercury', 'hood', '"#55c2ad"'],
    ['Use Mercury for Shade', 'hood', '"#55c2ad"'],
    ['Set Mercury to Tangerine', 'hull', '"#ff5577"'],
    ['Set Color level to 8', 'number', '8'],
    ['Set Level to #ff4422', 'tint', '"#ff4422"'],
    ['Increase Spokes to 9', 'spokes', '9'],
    ['Set Spokes to 32', 'spokes', '32'],
    ['Set Air pressure to 50%, keep Spokes unchanged', 'pressure', '0.5'],
    ['Turn off Lantern', 'lamp', 'false'],
  ]) {
    const item = propose(request);
    assert.deepEqual([item.status, item.name, item.after], ['proposed', name, after], request);
  }
  for (const request of ['Do not turn off Lantern', 'Set Mercury to Tangerine, leave HeliPad untouched',
    'Increase Spokes to 5', 'Set Spokes to 8 and hide Lantern']) {
    assert.equal(propose(request).status, 'declined', request);
  }
});

test('control proposals decline wrong subjects, compound edits and conflicting preservation instructions', t => {
  const propose = fixture(t);
  const edits = [];
  for (const request of [
    'Set Mercury to Shade',
    'Color level: #ff4422',
    'Set Air pressure to 50%, preserve Spokes and hide Lantern',
    'Set Air pressure to 50% without touching Spokes, hide Lantern',
    'Set Mercury to Tangerine, leave (HeliPad) untouched',
    'Set Mercury to Tangerine, leave Crane/HeliPad untouched',
    'Set Mercury to Tangerine, leave both exports unchanged',
    'Set Mercury to Tangerine, preserve the other export',
    'Turn off Lantern, keep every control unchanged',
    'Turn off Lantern, leave the entire project unchanged',
    'Bump Spokes to 5',
    'Set Spokes to 3²',
  ]) {
    const result = propose(request);
    if (result.status !== 'declined') edits.push([request, result.name, result.before, result.after]);
  }
  assert.deepEqual(edits, []);
});

test('explicit named bindings resist article and preservation-tail ambiguity', t => {
  const root = mkdtempSync(join(tmpdir(), 'direction-literal-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  writeFileSync(join(root, 'main.rg'), `
const first: Bool = control(true, label = "The Beacon")
const second: Bool = control(true, label = "Beacon")
const stars: Int = control(7, min = 1, max = 12, step = 1, label = "Stars")
fn flare(lit: Bool) -> Mesh {
    if lit { return box(0.2m, 0.2m, 0.2m) }
    return box(0.1m, 0.1m, 0.1m)
}
const Park = merge([flare(first), flare(second).at(0.1m * stars, 0m, 0m)])
export Park to "park.glb"
`);
  const project = openProject(root);
  const read = request => project.proposeControl('Park', request);
  assert.equal(read('Turn off Beacon').name, 'second');
  assert.equal(read('Set Stars to 8, preserve Beacon').name, 'stars');
  const edits = [];
  for (const request of ['Set The Beacon to off', 'The Beacon: off', 'Turn off The Beacon']) {
    const result = read(request);
    if (result.status === 'proposed' && result.name !== 'first') edits.push([request, result.name]);
  }
  for (const request of [
    'Set Stars to 8, preserve Beacon, never mind',
    'Set Stars to 8, preserve Beacon, cancel that',
    'Set Stars to 8, preserve Beacon, do nothing',
    'Set Stars to 8 without changing anything',
    'Set Stars to 8 without changing its value',
  ]) {
    const result = read(request);
    if (result.status === 'proposed') edits.push([request, result.name]);
  }
  assert.deepEqual(edits, []);
});

test('preservation clauses respect display names of labels, aliases and uppercase targets', t => {
  const root = mkdtempSync(join(tmpdir(), 'direction-names-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  writeFileSync(join(root, 'main.rg'), `
const cut: Float = control(0.4, min = 0, max = 1, step = 0.01, label = "SkyLight", aliases = ["DayGlow", "UVBrightness"])
const Lantern = box(0.2m, 0.2m * cut, 0.2m)
const LEDBar = Lantern.at(0.2m, 0m, 0m)
export Lantern to "lantern.glb"
export LEDBar to "beam.glb"
`);
  const project = openProject(root);
  const ask = request => project.proposeControl('Lantern', request);
  const valid = ask('Set SkyLight to 0.9');
  assert.equal(valid.name, 'cut');
  assert.deepEqual(valid.affectedTargets.sort(), ['LEDBar', 'Lantern']);
  const names = ['SkyLight', 'DayGlow', 'LEDBar', 'Sky Light', 'Day Glow', 'UV Brightness', 'LED Bar'];
  const wrong = names.filter(keep => ask('Set SkyLight to 0.9, leave ' + keep + ' untouched').status !== 'declined');
  assert.deepEqual(wrong, []);
});
