import assert from 'node:assert/strict';
import test from 'node:test';
import { compareWaymark, inspectWaymark, readWaymark, scoreWaymark } from '../benchmarks/authoring/waymark.mjs';
import { controlPatch } from '../src/control-value.mjs';
import { hash } from '../src/project.mjs';

// A toy graph with the same sharing topology. No measured example or unseen requests.
const files = {
  'riffglass.json': JSON.stringify({ format: 1, language: '0.1', entry: 'main.rg' }),
  'riffglass.lock.json': JSON.stringify({ format: 1, toolchain: '0.1.0', dependencies: [] }),
  'flip.rg': `pub fn cube(w: Length, a: String, b: String, r: Angle, n: Int, feet: Bool) -> Mesh {
    if feet { return box(w, w, w).paint(a).rotate(0deg, r, 0deg) }
    return box(w, w, w).paint(b)
  }`,
  'main.rg': `use "flip.rg"
const finish: String = control("#012345", format = "hex6")
const paper: String = control("#456789", format = "hex6")
const backdrop: String = control("#999999", format = "hex6")
const caseWidth: Length = control(0.32m, min = 0.25m, max = 0.48m, step = 0.01m)
const lean: Angle = control(-5deg, min = -20deg, max = 20deg, step = 1deg)
const minute: Int = control(17, min = 0, max = 59, step = 1)
const showFeet: Bool = control(true)
const duration: Time = control(4s, min = 2s, max = 8s, step = 0.5s)
const arc: Angle = control(120deg, min = 30deg, max = 360deg, step = 5deg)
const tagline: String = control("A")
const station: String = control("B")
const lastLine: String = control("C")
input Waymark: Mesh = cube(caseWidth, finish, paper, lean, minute, showFeet)
video Daybreak {
  sequence [showcase(Waymark.rotate(0deg, arc, 0deg), duration), card(tagline, backdrop, 1s)]
}
video LastTrain {
  sequence [showcase(Waymark, duration).withCaption(station), card(lastLine, backdrop, 1s)]
}
export Daybreak to "a.mp4" at 24fps
export LastTrain to "b.mp4" at 24fps
export Waymark to "c.glb"`,
};
const project = inspectWaymark(files);
const cases = Array.from({ length: 60 }, (_, i) => ({
  id: 'W' + String(i + 1).padStart(2, '0'), target: ['Waymark', 'Daybreak', 'LastTrain'][Math.floor(i / 20)],
  style: ['direct', 'casual', 'context'][i % 3], request: 'Synthetic ' + i,
  expect: i % 20 < 14 ? { name: 'minute', value: i % 20 } : null,
}));
function proposal(target, name, value) {
  const id = 'main.rg#' + name, decl = project.program.declarations.get(id);
  const { before, after, offset } = controlPatch(project.source, decl, value);
  return { status: 'proposed', target, name, value, id, before, after, offset, path: 'main.rg', type: decl.type,
    affectedTargets: project.targets[id], expectedSha256: project.sha256 };
}
const decline = target => ({ status: 'declined', target, reason: 'No single edit.', candidates: [] });
const check = (expect, response) => scoreWaymark(project, { target: 'Daybreak', expect }, response).strict;

test('only the three colors ignore case and only numeric controls admit absolute tolerance', () => {
  for (const name of ['finish', 'paper', 'backdrop', 'tagline']) {
    assert.equal(check({ name, value: '#aabbcc' }, proposal('Daybreak', name, '#AABBCC')), name !== 'tagline');
  }
  const expect = { name: 'caseWidth', value: 0.4 };
  assert.ok(check(expect, proposal('Daybreak', 'caseWidth', 0.4000000001)));
  assert.ok(!check(expect, proposal('Daybreak', 'caseWidth', 0.40000001)));
  for (const [name, value] of [['showFeet', false], ['lean', -11], ['arc', 240], ['duration', 5.5]]) {
    assert.ok(check({ name, value }, proposal('Daybreak', name, value)));
  }
});

test('reject stale, mislabeled, unreachable and multi-literal edits even with a matching claimed value', () => {
  const expect = { name: 'minute', value: 29 }, p = proposal('Daybreak', 'minute', 29);
  assert.ok(check(expect, p));
  for (const bad of [{ target: 'LastTrain' }, { path: 'flip.rg' }, { id: 'main.rg#lean' }, { type: 'Angle' },
    { before: '16' }, { offset: p.offset + 1 }, { expectedSha256: hash('other') }, { affectedTargets: ['Daybreak'] },
    { after: '30' }, { after: '29 + 0' }, { after: '29 /* extra bytes */' }, { after: '17' }]) {
    assert.ok(!check(expect, { ...p, ...bad }));
  }
  assert.ok(!check({ name: 'station', value: 'Z' }, proposal('Daybreak', 'station', 'Z')));
  assert.ok(!check(null, p));
  assert.ok(check(null, decline('Daybreak')));
  for (const bad of [decline('LastTrain'), { status: 'error' }, { ...decline('Daybreak'), reason: '' },
    { ...decline('Daybreak'), candidates: null }, { ...decline('Daybreak'), after: '29' }]) assert.ok(!check(null, bad));
  assert.throws(() => inspectWaymark({ ...files, 'main.rg': files['main.rg'].replace('card(tagline', 'card(lastLine') }));
});

test('freeze bytes, ordered IDs, budgets, legal gold, style, line length and target reachability', () => {
  const raw = Buffer.from(JSON.stringify(cases));
  assert.deepEqual(readWaymark(raw, hash(raw), project), cases);
  assert.throws(() => readWaymark(Buffer.concat([raw, Buffer.from(' ')]), hash(raw), project));
  for (const change of [r => r.reverse(), r => r[0].expect = null, r => r[0].expect.value = 17,
    r => r[0].expect.value = 60, r => r[0].style = 'other', r => r[0].request = 'a\nb',
    r => r[0].request = '🕰'.repeat(151), r => r[0].expect = { name: 'arc', value: 90 }]) {
    const rows = structuredClone(cases);
    change(rows);
    const bytes = Buffer.from(JSON.stringify(rows));
    assert.throws(() => readWaymark(bytes, hash(bytes), project));
  }
});

test('one proposal per arm, error retention, strict differences and replay with no resolver', () => {
  const events = [], calls = [];
  const resolve = baseline => (target, text) => {
    const i = Number(text.split(' ')[1]);
    calls.push([baseline, target, i]);
    if (baseline && i === 0) throw Error('synthetic stop');
    if (baseline && i < 6 || !cases[i].expect) return decline(target);
    return proposal(target, 'minute', cases[i].expect.value);
  };
  const resolvers = { baseline: resolve(true), candidate: resolve(false) };
  const result = compareWaymark(project, cases, resolvers, null, line => events.push(line));
  assert.equal(calls.length, 120);
  assert.equal(new Set(calls.map(String)).size, 120);
  assert.equal(events.length, 240);
  assert.equal(result.journalSha256, hash(events.join('')));
  assert.equal(result.arms[0].summary.combined.errors, 1);
  assert.equal(result.arms[1].summary.combined.strictChanges, 42);
  assert.equal(result.arms[1].summary.combined.correctRefusals, 18);
  assert.equal(result.paired.combined.changes.net, 6);
  assert.equal(result.met, true);
  assert.deepEqual(compareWaymark(project, cases, null, result), result);
  const changed = structuredClone(result);
  changed.arms[1].rows[14].response = proposal('Waymark', 'minute', 8);
  const replay = compareWaymark(project, cases, null, changed);
  assert.deepEqual(replay.paired.combined.refusals.losses, ['W15']);
  assert.equal(replay.arms[1].summary.combined.unsolicited, 1);
  assert.equal(replay.goals.noWrongProposals, false);
  assert.equal(replay.met, false);
  assert.notEqual(replay.journalSha256, result.journalSha256);
});
