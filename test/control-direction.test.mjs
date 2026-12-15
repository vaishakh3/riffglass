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

test('questions, explicit directions, typed corrections and quoted replacements agree with one reachable control', t => {
  const { project, saved } = setup(t, palette
    .replace('aliases = ["count"]', 'label = "Blocks by row", aliases = ["count"]')
    .replace('"Shell", "Body paint"', '"Shell", "Body paint", "Hull colour"'));
  const initial = saved();
  for (const [target, text, name, value] of [
    ['Gallery', 'For Gallery, repaint the shell in Ocean.', 'enamel', '#15688a'],
    ['Gallery', 'Use the Ocean preset on the hull color.', 'enamel', '#15688a'],
    ['Gallery', 'Can we get the finish of the body in peach?', 'enamel', '#fcd594'],
    ['Gallery', 'Change the shell from #602812 to Ocean.', 'enamel', '#15688a'],
    ['Gallery', 'Please keep the pedestal on and set the width to 25cm.', 'width', 0.25],
    ['Gallery', 'Leave count and gloss as they are, but set the width to 24cm.', 'width', 0.24],
    ['Gallery', 'Could you bring the count up to 7?', 'copies', 7],
    ['Gallery', 'Take blocks by row down to 1.', 'copies', 1],
    ['Gallery', 'Give me a count of 5.', 'copies', 5],
    ['Gallery', 'Make the gloss .65. Sorry, I meant 75%.', 'gloss', 0.75],
    ['Gallery', 'I said 5 for count. Make that 4.', 'copies', 4],
    ['Gallery', 'I had Peach in mind for shell, but use Ocean instead.', 'enamel', '#15688a'],
    ['Gallery', 'Can we see Gallery without the pedestal?', 'shown', false],
    ['Reel', 'Can the title read “  Cedar, and ‘Pear’  ”?', 'caption', '  Cedar, and ‘Pear’  '],
    ['Reel', 'Swap "Here" for "Out There" in the title.', 'caption', 'Out There'],
    ['Reel', 'I’d like a beat of 0.75 seconds.', 'beat', 750],
    ['Reel', 'Change caption from "Here" to "2² and ½".', 'caption', '2² and ½'],
    ['Reel', 'Could you change the title to "RED"?', 'caption', 'RED'],
    ['Reel', 'Set caption to "Tea". Actually, use "Coffee".', 'caption', 'Coffee'],
  ]) {
    const edit = project.proposeControl(target, text);
    assert.deepEqual([edit.status, edit.name, edit.value], ['proposed', name, value], text);
  }
  for (const text of [
    'I’d like the hue of the shell to be Peach.', 'For Empty, repaint the shell in Ocean', 'Raise count down to 2',
    'Bring count down to 8', 'Bring the count up to 1', 'Change count from 4 to 7',
    'Adjust count by 2', 'Set count to 3³', 'Set count to 2, keep the pedestal off',
    'Set shell to Ocean. Actually, turn off the pedestal.',
    'Preserve the shell, but change the body finish to Ocean',
    'Set Shell to Ocean while keeping Empty as is', 'Set count to 4 and show pedestal',
    'Leave gloss the same, but turn off the pedestal and raise count to 8',
    'Set width to 25cm without changing the location', 'Turn the pedestal off unless gloss is low',
    'Set width to 25cm, preserve pedestal, never mind', 'Preserve the count and set it to 7',
    'Set width to 22cm if possible', 'Set shell to Ocean or Peach',
  ]) assert.equal(project.proposeControl('Gallery', text).status, 'declined', text);
  for (const text of [
    'Swap "here" for "GOODBYE" in the title', 'Change title from "Earlier" to "NOW"',
    'Title: "One". I meant "Two" and set beat to .75s', 'Set caption to "Tea" or "Coffee"',
  ]) assert.equal(project.proposeControl('Reel', text).status, 'declined', text);
  assert.deepEqual(saved(), initial);
});

test('a changed word order still needs a complete subject, one value and the right target', t => {
  const text = palette
    .replace('label = "Title"', 'label = "Front text"')
    .replace('control(250ms,', 'control(250ms, label = "Duration",')
    .replace('control(false, label = "High rate")', 'control(false, label = "Group badges by color")');
  const { project, saved } = setup(t, text);
  const initial = saved();
  for (const [target, request, name, value] of [
    ['Gallery', 'On second thought, could we try the Ocean shell?', 'enamel', '#15688a'],
    ['Gallery', 'For body finish I’d like to use Peach.', 'enamel', '#fcd594'],
    ['Gallery', 'Actually, make Peach the finish of the body, please.', 'enamel', '#fcd594'],
    ['Gallery', 'Try changing the finish on the body to #123abc.', 'enamel', '#123abc'],
    ['Gallery', 'Use #bb5532 for the finish on the body.', 'enamel', '#bb5532'],
    ['Gallery', 'Paint the body in Ocean, keep the rest as is.', 'enamel', '#15688a'],
    ['Gallery', 'Keep the same width but adjust gloss to .25.', 'gloss', 0.25],
    ['Gallery', 'Set the width in the model to 28 cm.', 'width', 0.28],
    ['Gallery', 'Widen the width to 280 mm.', 'width', 0.28],
    ['Gallery', 'Set the gloss value to .44 and keep the pedestal on.', 'gloss', 0.44],
    ['Reel', 'For the video, write “To and fro” as the front text.', 'caption', 'To and fro'],
    ['Reel', 'Set the front text to the words “  Mon Bijou  ”.', 'caption', '  Mon Bijou  '],
    ['Reel', 'Group the badges by color, please.', 'fast', true],
    ['Reel', 'Turn on the option to group badges by colour.', 'fast', true],
    ['Reel', 'Could the film run for 0.32s?', 'beat', 320],
    ['Reel', 'Extend Reel to a duration of 0.4 seconds.', 'beat', 400],
  ]) {
    const proposal = project.proposeControl(target, request);
    assert.deepEqual([proposal.status, proposal.name, proposal.value], ['proposed', name, value], request);
  }
  for (const [target, request] of [
    ['Gallery', 'Use Ocean for the finish on the seat'],
    ['Gallery', 'Make Ocean the finish and update copies to 5'],
    ['Gallery', 'Set the gloss in the video to .6'],
    ['Gallery', 'For gloss, can you set width to 23cm?'],
    ['Gallery', 'Paint the body Peach and leave Empty as before'],
    ['Gallery', 'Widen width to 20 cm'],
    ['Gallery', 'Use Ocean for the body, preserve the same shell'],
    ['Gallery', 'Set body to Ocean. Keep Gallery exactly as it is'],
    ['Gallery', 'For Empty, use Ocean for the body'],
    ['Reel', 'Extend the film to a duration of 200 ms'],
    ['Reel', 'Extend the film to a duration of 0.4m'],
    ['Reel', 'Change front text from “Before” to “After”'],
    ['Reel', 'Use "NEW" for the front text, preserve the front text'],
    ['Reel', 'Group the badges by color and extend duration to 0.4 seconds'],
    ['Reel', 'Change the front text to the words Test A'],
  ]) assert.equal(project.proposeControl(target, request).status, 'declined', request);
  assert.deepEqual(saved(), initial);
});

test('dimension qualifiers and object shorthand cannot erase a property name', t => {
  const { project, saved } = setup(t, palette
    .replace('label = "Body finish"', 'label = "Frame color"')
    .replace('control(0.27m,', 'control(0.27m, label = "Frame width",')
    .replace('control(5px,', 'control(5px, label = "Heading width",'));
  const start = saved();
  const change = text => project.proposeControl('Gallery', text);
  assert.equal(change('Set frame width to 24cm wide').value, 0.24);
  assert.equal(change('Set frame width to 24cm, keep frame color unchanged').value, 0.24);
  for (const request of [
    'Set frame width to 24cm in height', 'Set frame width to 24cm deep',
    'Set frame width to 24cm, keep the frame unchanged', 'Set frame width to 24cm without changing the frame',
    'Set frame width to 24cm, actually 22cm tall', 'Set frame width from 27cm high to 24cm wide',
    'Paint the frame Ocean', 'Make the frame width 16cm tall',
  ]) assert.equal(change(request).status, 'declined', request);
  assert.equal(project.proposeControl('Reel', 'Set heading width to 8px high').status, 'declined');
  assert.equal(project.proposeControl('Reel', 'Set heading width to 8px wide').value, 8);
  assert.deepEqual(saved(), start);
});

test('a signed amount needs an explicit destination before any topic or scope rewrite', t => {
  const { project } = setup(t);
  const propose = text => project.proposeControl('Gallery', text);
  for (const sign of ['-', '−', '+']) {
    const number = sign + '5deg';
    for (const phrase of [
      'Move tilt angle ', 'Shift tilt angle by ', 'Slide spin ', 'For tilt angle, ',
      'For tilt angle, I want ', 'On Gallery, adjust spin ', 'Set tilt angle to 8deg, actually ',
    ]) assert.equal(propose(phrase + number).status, 'declined', phrase + number);
    for (const phrase of ['Set tilt angle to ', 'Tilt angle: ', 'Spin=', 'Change spin from -3deg to ']) {
      assert.equal(propose(phrase + number).value, sign === '+' ? 5 : -5, phrase + number);
    }
  }
  assert.equal(propose('Set spin to −.5deg').value, -0.5);
  assert.equal(propose('Move spin −.5deg').status, 'declined');
  assert.equal(project.proposeControl('Reel', 'Set title to "Shift −5cm"').value, 'Shift −5cm');
});
