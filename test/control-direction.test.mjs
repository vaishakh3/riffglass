import assert from 'node:assert/strict';
import { readdirSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { initializeProject } from '../src/templates.mjs';
import { hash } from '../src/project.mjs';

const palette = [
  'pub const enamel: String = control("#602812", label = "Body finish", aliases = ["Shell", "Body paint"],',
  '    format = "hex6", choices = [choice("Ocean", "#15688a"), choice("Peach", "#fcd594")])',
  'pub const copies: Int = control(3, min = 1, max = 9, step = 1, aliases = ["count"], choices = [choice("pair", 2)])',
  'pub const spin: Angle = control(-((3deg)), min = -10deg, max = 10deg, step = 1deg, label = "Tilt angle")',
  'pub const width: Length = control(0.27m, min = 0.15m, max = 0.29m, step = 0.01m)',
  'pub const gloss: Float = control(0.5, min = 0.0, max = 1.0, step = 0.01)',
  'pub const shown: Bool = control(true, label = "Show base", aliases = ["pedestal"])',
  'pub const caption: String = control("Here", label = "Title", choices = [choice("Ocean", "ACQUA")])',
  'pub const beat: Time = control(250ms, min = 200ms, max = 1000ms, step = 10ms)',
  'pub const offset: Pixels = control(5px, min = 0px, max = 10px, step = 1px)',
  'pub const fast: Bool = control(false, label = "High rate")',
  '',
].join('\r\n');
const entry = `use "palette.rg"
const Block = box(width, 0.1m, 0.5m).paint(enamel).material(gloss, 0.2)
fn display() -> Mesh {
    if shown { return Block.rotate(0deg, spin, 0deg).row(copies, 1m) }
    return Block
}
const Gallery = display()
fn alternate() -> Mesh {
    if false { return Block }
    return box(1m, 1m, 1m)
}
const Empty = alternate()
fn speed() -> Fps {
    if fast { return 30fps }
    return 24fps
}
fn nameplate() -> String {
    if offset > 3px { return caption }
    return ""
}
video Reel { sequence [card(nameplate(), "FORTE", beat)] }
export Gallery to "gallery.glb"
export Empty to "empty.glb"
export Reel to "reel.mp4" at speed()
`;

function setup(t, text = palette) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-direction-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const put = (name, data) => writeFileSync(join(root, name), data);
  put('palette.rg', text);
  put('main.rg', entry);
  const saved = () => readdirSync(root).sort().map(path => [path, hash(readFileSync(join(root, path)))]);
  return { root, put, saved, project: openProject(root) };
}

test('metadata is independent of evaluation, local edits and caller mutation', t => {
  const { root, project, put, saved } = setup(t);
  const disk = saved();
  const controls = project.controls('Gallery');
  assert.deepEqual(controls.map(c => c.name).sort(), ['copies', 'enamel', 'gloss', 'shown', 'spin', 'width']);
  assert.deepEqual(project.controls('Reel').map(c => c.name).sort(), ['beat', 'caption', 'fast', 'offset']);
  const finish = controls.find(c => c.name === 'enamel');
  assert.equal(finish.sha256, hash(palette));
  assert.equal(finish.readOnly, false);
  finish.choices[0].value = '#deadbe';
  finish.location.line = 200;
  finish.aliases[0] = 'Replacement';
  const edit = project.proposeControl('Gallery', 'Use Ocean for the shell.');
  assert.equal(edit.status, 'proposed');
  assert.equal(edit.value, '#15688a');
  assert.equal(edit.expectedSha256, hash(palette));
  assert.equal(edit.path, 'palette.rg');
  assert.deepEqual(edit.affectedTargets, ['Gallery', 'Empty']);
  assert.equal(edit.before, '"#602812"');
  assert.equal(edit.after, '"#15688a"');
  assert.equal(edit.offset, palette.indexOf(edit.before));
  assert.deepEqual(saved(), disk);
  assert.notEqual(project.proposeControl('Empty', 'Set Shell to Ocean').revision, edit.revision);
  assert.notEqual(project.proposeControl('Gallery', 'Set Shell to Peach').revision, edit.revision);
  put('main.rg', entry + '// unrelated text\n');
  assert.equal(project.proposeControl('Gallery', 'Shell: Ocean').revision, edit.revision);
  assert.notEqual(openProject(root).proposeControl('Gallery', 'Shell: Ocean').revision, edit.revision);
  assert.throws(() => project.controls('Missing'), { code: 'RG404' });
  assert.throws(() => project.proposeControl('Missing', 'Shell: Ocean'), { code: 'RG404' });
  for (const request of [null, true, {}, ' ', 'x'.repeat(513)]) {
    assert.throws(() => project.proposeControl('Gallery', request), { code: 'RG429' });
  }
});

test('proposals round-trip through the compiler in authored units without rewriting anything else', t => {
  const { root, project, put } = setup(t);
  for (const [target, request, name, value, spelling] of [
    ['Gallery', 'Could you please set the body-paint to “ocean”?', 'enamel', '#15688a'],
    ['Gallery', 'Paint the body finish #F43628, keeping everything else unchanged.', 'enamel', '#f43628'],
    ['Gallery', 'Change palette.rg#enamel to Peach.', 'enamel', '#fcd594'],
    ['Gallery', 'Use pair for count', 'copies', 2],
    ['Gallery', 'Raise copies to 7', 'copies', 7],
    ['Gallery', 'Set tilt angle to −5 degrees.', 'spin', -5, '-5deg'],
    ['Gallery', 'Set tilt angle to +7°', 'spin', 7, '7deg'],
    ['Gallery', 'Set width to 29cm', 'width', 0.29, '0.29m'],
    ['Gallery', 'Width = 150 millimetres', 'width', 0.15, '0.15m'],
    ['Gallery', 'Switch the pedestal off', 'shown', false],
    ['Gallery', 'Hide the pedestal', 'shown', false],
    ['Gallery', 'Set gloss to 55%', 'gloss', 0.55],
    ['Reel', 'Turn on high rate', 'fast', true],
    ['Reel', 'Change offset to 7 pixels', 'offset', 7, '7px'],
    ['Reel', 'Beat: .5 seconds', 'beat', 500, '500ms'],
    ['Reel', 'Set the Title to "  Rain and sun / #33  "', 'caption', '  Rain and sun / #33  '],
    ['Reel', 'Title should read “Blue’s ‘and’”', 'caption', 'Blue’s ‘and’'],
    ['Reel', 'Title: "Ocean"', 'caption', 'Ocean'],
    ['Reel', 'Title: Ocean', 'caption', 'ACQUA'],
  ]) {
    const edit = project.proposeControl(target, request);
    assert.equal(edit.status, 'proposed', request + ' ' + edit.reason);
    assert.equal(edit.id, 'palette.rg#' + name);
    assert.equal(edit.name, name);
    assert.equal(edit.value, value);
    assert.equal(edit.after, spelling ?? JSON.stringify(value));
    assert.equal(palette.slice(edit.offset, edit.offset + edit.before.length), edit.before);
    if (name === 'spin') assert.equal(edit.before, '-((3deg))');
    if (name === 'fast') assert.deepEqual(edit.affectedTargets, ['Reel']);
    put(edit.path, palette.slice(0, edit.offset) + edit.after + palette.slice(edit.offset + edit.before.length));
    const after = openProject(root).controls(target).map(c => [c.id, c.value]);
    assert.deepEqual(after, project.controls(target).map(c => [c.id, c.name === name ? value : c.value]));
  }
});

test('declines ambiguity, relative, compound, contradictory, malformed and unreachable directions', t => {
  const { saved, project } = setup(t);
  const initial = saved();
  for (const request of [
    'Body finish #602812', 'Body finish #A1B2C', 'Body finish "scarlet"', 'Choose ocean', 'Body finish red',
    'Paint shell Ocean and set count to 4', 'Body finish: Peach, without changing the shell',
    'Set shell to Peach but do not update Empty', 'Make shell Ocean and keep Empty unchanged',
    'Use Peach for shell. Leave Gallery untouched.', 'Set gloss to 0.1, keep changing copies to 7',
    'Lower copies to 8', 'Increase copies by 2', 'Raise copies 5', 'Set copies to 3.1', 'Set copies to 99',
    'Set width to 15', 'Width: 10mm', 'Width: 0.9s', 'Width: .25cm or .27m', 'Set width to currentWidth / 2',
    'Width: NaN', 'Set width to 3e-1m', 'Set gloss to 150%', 'Set tilt angle +5deg', 'Set count to 2 if possible',
    'High rate: true', 'Change caption to "CUT"', 'Switch pedestal off then on', 'Set shell to #22\u202e2000',
    'Set shell to #111111\nShell: Peach', 'Set spin to -3deg', '“Title”: "RED"', '“', '`process.exit()`',
  ]) {
    const result = project.proposeControl('Gallery', request);
    assert.equal(result.status, 'declined', request);
    assert.ok(result.reason && result.candidates.length <= 8 && !('after' in result));
  }
  for (const text of ['Title RED', 'Title: "one" "two"', 'Title: "" or "TWO"', 'Title: "\ud800"', 'Title: "Now\nLater"']) {
    assert.equal(project.proposeControl('Reel', text).status, 'declined');
  }
  assert.deepEqual(saved(), initial);
  const ambiguous = setup(t, palette.replace('["count"]', '["count", "shell"]')).project;
  assert.equal(ambiguous.proposeControl('Gallery', 'Set shell to Peach').status, 'declined');
  assert.equal(ambiguous.proposeControl('Gallery', 'Set body finish to Peach').status, 'proposed');
});

test('a shared control cannot silently violate a named preservation instruction', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-bridge-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const project = openProject(root);
  const name = 'CreekCrossing';
  for (const keep of ['CanalCrossing', 'the Canal Crossing', 'deck finish']) {
    assert.equal(project.proposeControl(name, 'Deck finish: #ff0044, leave ' + keep + ' unchanged.').status, 'declined');
  }
  assert.deepEqual(project.proposeControl(name, 'Creek span: 6m, leave Canal Crossing unchanged').affectedTargets, [name]);
});
