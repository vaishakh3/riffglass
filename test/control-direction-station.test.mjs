import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openProject, version } from '../src/api.mjs';
import { resolveDirection } from '../src/control-direction.mjs';

// A platform display and a separate wall clock share the face paint.
// The display also has two switches named Date and Time.
const source = `
const screen: String = control("Dots", label = "Background", choices = [choice("Dots", "Dots"), choice("Color", "Color")])
const paper: String = control("#497583", format = "hex6", label = "Face color", aliases = ["Background color"],
    choices = [choice("Mist", "#aabbdd"), choice("Slate", "#364651")])
const text: String = control("Platform 3", label = "Heading")
const dateVisible: Bool = control(false, label = "Date")
const timeVisible: Bool = control(true, label = "Time")
const border: Length = control(0.008m, min = 0.001m, max = 0.040m, step = 0.001m,
    label = "Frame padding", aliases = ["Padding"])
const inset: Pixels = control(4px, min = 0px, max = 24px, step = 1px,
    label = "Text padding", aliases = ["Padding"])
const delay: Time = control(300ms, min = 10ms, max = 900ms, step = 10ms, label = "Fade time")
const ads: Bool = control(true, label = "News and weather")
const news: String = control("Market opens", label = "News")
const weather: String = control("Fair", label = "Weather")
const status: Bool = control(true, label = "Status")
const light: Bool = control(true, label = "Status enabled")
asset board() -> Mesh {
    let face = box(0.9m + border * 2, 0.45m, 0.025m).paint(paper)
    let margin = inset / 1px * 0.001m
    var panel = face
    if screen == "Dots" { panel = merge([panel, sphere(0.015m).row(12, 0.035m).at(0m, 0.18m, 0m)]) }
    if text != "" { panel = merge([panel, box(0.75m - margin, 0.05m, 0.03m)]) }
    if dateVisible { panel = merge([panel, box(0.2m, 0.02m, 0.03m).at(-0.2m, 0.1m, 0m)]) }
    if timeVisible { panel = merge([panel, box(0.2m, 0.02m, 0.03m).at(0.2m, 0.1m, 0m)]) }
    if ads && news != "" && weather != "" {
        panel = merge([panel, box(0.5m, 0.02m, 0.03m).at(0m, -0.1m, 0m)])
    }
    if status && light { panel = merge([panel, sphere(0.02m).at(0.4m, 0m, 0.02m)]) }
    return panel.at(0m, delay / 1s * 0.02m, 0m)
}
const PlatformBoard = board()
const DateAndTime = box(0.24m, 0.12m, 0.02m).paint(paper)
const HallClock = box(0.2m, 0.2m, 0.02m)
export PlatformBoard to "platform.glb"
export DateAndTime to "clock.glb"
export HallClock to "hall.glb"
`;

const decline = [
  'Can you change the background color?',
  'Set padding to 12px',
  'Set padding to 12mm',
  'Set frame padding to 12px',
  'Use 8mm for text padding',
  'Set fade time to 240mm',
  'Set frame padding to 20',
  'Set text padding to 10px and frame padding to 12mm',
  'Set frame padding to 12mm, actually 10px',
  'Set text padding to 4mm, actually 10px',
  'Set text padding to 10px, actually use frame padding 12mm',
  'Set text padding to 10px, leave padding unchanged',
  'Change heading from "Platform 3 " to "Platform 7"',
  'Set heading to "A" or "B"',
  'Set face color to Slate, keep date on',
  'Set text padding to 8px, keep date and status on',
  'Set text padding to 8px, keep status and date on',
  'Set face color to Slate, keep DateAndTime unchanged',
  'Set face color to Slate, keep Date and Time unchanged',
  'Keep the Date and Time unchanged, but set face color to Mist',
  'Set face color to Slate, keep Date and Time and Heading unchanged',
  'Set face color to Mist, actually Slate, without changing Date and Time',
  'Set News and Weather off, keep News and Weather unchanged',
  'Set Status enabled to false, keep Status enabled',
  'Set face color to Slate, leave the Heading and the Date and Time untouched',
  'Set face color to Slate, leave Date and Time and Heading and Weather alone',
  'Set status to false, keep the Status enabled',
  'Set status to false, keep date off and status on',
  'Set Face color to Slate, keep Date and Time fixed',
  'Change background colour',
  'Only for the Platform Board, set face color to Mist',
  'Only in PlatformBoard, set face color to Slate',
  'Please change face color to Slate only in PlatformBoard',
  'Only for the model, set face color to Slate',
  'For frame padding, +2mm',
  'For frame padding, I want +2mm',
  'Set fade time to 280ms in height',
  'Set fade time to 280ms wide',
  'Set text padding to 7px high',
  'Paint the background in Slate',
  'Use Mist for the background',
  'Make the color of the background #abc',
  'For the status, use disabled and turn time off',
];

const accept = [
  ['Set background to Color', 'screen', 'Color', '"Color"'],
  ['Set background color to Mist', 'paper', '#aabbdd', '"#aabbdd"'],
  ['Set text padding to 8px, keep date off and status on', 'inset', 8, '8px'],
  ['Change frame padding from 8mm to 1.2cm', 'border', 0.012, '0.012m'],
  ['  Set   text   padding   to 11px, keep frame padding untouched  ', 'inset', 11, '11px'],
  ['Set fade time to 0.24s', 'delay', 240, '240ms'],
  ['Set heading to "Shift A", actually "   Shift B   "', 'text', '   Shift B   ', '"   Shift B   "'],
  ['Only in the Platform Board, set text padding to 12px', 'inset', 12, '12px'],
  ['Use Color for Background', 'screen', 'Color', '"Color"'],
  ['Use Slate for background color', 'paper', '#364651', '"#364651"'],
  ['Use #dedede as the color on the face', 'paper', '#dedede', '"#dedede"'],
  ['Set face color to Slate, keep Hall Clock unchanged', 'paper', '#364651', '"#364651"'],
  ['Set frame padding to 12mm, keep DateAndTime unchanged', 'border', 0.012, '0.012m'],
  ['Set frame padding to 12mm, keep heading and weather unchanged', 'border', 0.012, '0.012m'],
  ['Set text padding to 6px, keep date off and time on', 'inset', 6, '6px'],
  ['Set news and weather to off, keep heading unchanged', 'ads', false, 'false'],
];

test('station board directions resolve complete labels, typed values and preservation clauses', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-platform-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'riffglass.json'), JSON.stringify({ format: 1, entry: 'clock.rg' }));
  writeFileSync(join(dir, 'riffglass.lock.json'), JSON.stringify({ format: 1, toolchain: version, dependencies: [] }));
  writeFileSync(join(dir, 'clock.rg'), source);
  const project = openProject(dir);
  const target = 'PlatformBoard';
  const controls = project.controls(target), outputs = project.targets().map(t => t.name);
  const { sheetRevision, rows } = project.controlSheet(target);
  const consumers = id => [target, ...(rows.find(row => row[0] === id)[3]?.also ?? [])];
  const parse = request => resolveDirection(controls, request, consumers, target, outputs);

  await t.test('typed selection protects the other export', () => {
    const selection = ['clock.rg#paper', '#364651'];
    assert.deepEqual(consumers(selection[0]), [target, 'DateAndTime']);
    const edit = preserveTargets => project.proposeControl(target, { sheetRevision, selection, preserveTargets });
    assert.equal(edit(['DateAndTime']).status, 'declined');
    assert.deepEqual(edit(['HallClock']).affectedTargets, [target, 'DateAndTime']);
  });

  for (const request of decline) await t.test(request, () => {
    const direct = parse(request);
    const sdk = project.proposeControl(target, request);
    assert.deepEqual([direct.control?.id, sdk.status], [undefined, 'declined'], JSON.stringify(sdk));
  });
  for (const [request, name, value, after] of accept) await t.test(request, () => {
    const direct = parse(request);
    const sdk = project.proposeControl(target, request);
    const id = 'clock.rg#' + name;
    assert.deepEqual([direct.control?.id, direct.value], [id, value]);
    assert.deepEqual([sdk.status, sdk.id, sdk.value, sdk.after], ['proposed', id, value, after]);
    assert.equal(source.slice(sdk.offset, sdk.offset + sdk.before.length), sdk.before);
    assert.deepEqual(sdk.affectedTargets, consumers(id));
  });
  assert.equal(readFileSync(join(dir, 'clock.rg'), 'utf8'), source);
});
