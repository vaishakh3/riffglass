// Frozen setup from PROTOCOL.md. No camera search or framing reads here.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { composeModel } from 'riffglass';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const hashes = read('INPUTS.sha256').trim().split('\n');
function fixture(path) {
  const text = read('../../' + path);
  const sha256 = createHash('sha256').update(text).digest('hex');
  assert.ok(hashes.includes(sha256 + '  ' + path), 'Changed study fixture ' + path);
  return text;
}

// Only the radio's geometry and background carry over to the three-shot plan.
const { parts, background } = JSON.parse(fixture('docs/examples/radio.json'));
const radio = { parts, background };

// test/model-shots.test.mjs, project literal. Do not execute the test to load it.
fixture('test/model-shots.test.mjs');
const repeated = { fps: 8, background: '#1a2340', aspect: 0.75, parts: [
  { id: 'shell', shape: 'box', size: [0.6, 0.4, 0.1], at: [0, 0, 0], color: '#126856' },
  { id: 'key', shape: 'box', size: [0.09, 0.06, 0.04], row: { count: 2, gap: 0.15 },
    at: [0, -0.1, 0.07], color: '#efbd64' },
] };

// test/mesh-focus.test.mjs, including the original leading and trailing newline.
const shield = `
const studs = merge([
    box(0.14m, 0.17m, 0.04m).at(-0.17m, 0m, 0m),
    box(0.10m, 0.21m, 0.04m).at(0.14m, 0.03m, 0m)
]).namedPart("pair/stud")
const screen = box(1.1m, 0.7m, 0.04m).at(0m, 0m, 0.12m).namedPart("shield")
const Model = merge([studs, screen])
export Model to "model.glb"
`;
assert.ok(fixture('test/mesh-focus.test.mjs').includes(shield));

const vault = `const token = box(0.2m, 0.2m, 0.2m).namedPart("token")
const shell = box(0.8m, 0.8m, 0.8m).namedPart("shell")
const Model = merge([token, shell])
export Model to "model.glb"
`;
assert.ok(read('PROTOCOL.md').includes(vault));

// Use the same generated controls on the two handwritten models. Retain only
// the film suffix of a one-box plan, replacing its single focus literal.
const box = { background: '#182339', parts: [
  { id: 'focus', shape: 'box', size: [1, 1, 1], at: [0, 0, 0], color: '#ffffff' },
] };
function example(id, model, part, size, start, yaw, limit, expect) {
  const [width, height] = size.split('x').map(Number);
  const shot = 'detail', camera = { elevation: 8, padding: 0.12 };
  const custom = typeof model === 'string';
  const shots = [
    { id: 'lead', duration: 0.25, start: -45, yaw: 20, ...camera },
    { id: shot, duration: 1, start, yaw, part: custom ? 'focus' : part, ...camera },
    { id: 'tail', duration: 0.25, start: 135, yaw: 20, ...camera },
  ];
  let source = composeModel({ ...(custom ? box : model), fps: 8, aspect: width / height, shots });
  if (custom) {
    const index = source.indexOf('\nconst backdrop:');
    assert.ok(index > 0);
    const suffix = source.slice(index);
    assert.equal(suffix.split('part = "focus"').length, 2);
    source = model + suffix.replace('part = "focus"', 'part = ' + JSON.stringify(part));
  }
  return { id, source, shot, part, start, yaw, limit, size, expect };
}

export function cases() {
  return [
    example('back-of-dial', radio, 'dial', '144x256', 162, 36, 180, 'recover'),
    example('front-of-port', radio, 'port', '240x192', 18, -36, 180, 'recover'),
    example('second-key', repeated, 'copy2/key', '144x192', 198, -36, 180, 'recover'),
    example('twin-studs', shield, 'pair/stud', '240x240', -18, 36, 180, 'recover'),
    example('same-studs-small-turn', shield, 'pair/stud', '240x240', -18, 36, 30, 'decline'),
    example('enclosed-token', vault, 'token', '240x240', -18, 36, 180, 'decline'),
    example('front-of-dial', radio, 'dial', '144x256', -18, 36, 180, 'decline'),
  ];
}
