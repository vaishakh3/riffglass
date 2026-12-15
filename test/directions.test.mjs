import assert from 'node:assert/strict';
import test from 'node:test';
import { ablate, compareArms, fixtureFiles, measure, prepare, readDirections, score } from '../benchmarks/authoring/directions.mjs';
import { hash, json } from '../src/project.mjs';

// Synthetic modules, resolver and requests only. No dependency on the sealed file.
const brief = `// aliases = ["noise"], choices = []
pub const casing: String = control("#123456", label = "Paint 🟢", format = "hex6",
    aliases = ["Cover ]", "Fan"], choices = [choice("Blue", "#ABCDEF")])
pub const speed: Int = control(10, min = 0, max = 90, step = 1
    , aliases = ["Rate"], choices = [choice("Normal", 30)], label = "Rate")
pub const rise: Length = control(0.25m, min = 0.21m, max = 0.32m, step = 0.001m, aliases = ["Axis"])
pub const tilt: Angle = control(-3deg, min = -10deg, max = 20deg, step = 1deg, aliases = ["Pitch"])
pub const glaze: String = control("#152637", format = "hex6", aliases = ["Ceramic"])
pub const surface: String = control("#882211", format = "hex6", aliases = ["Wood"])
pub const logo: String = control("A", description = "aliases = []", aliases = ["Mark"])
pub const time: Time = control(3s, min = 2s, max = 10s, step = 1s, aliases = ["Cut"])
pub const cast: Bool = control(true, aliases = ["Drop shadows"])
pub const fill: Float = control(0.3, min = 0.0, max = 1.0, step = 0.01, aliases = ["Brightness"])
`.replaceAll('\n', '\r\n');

const main = `use "brief.rg"
const Fan = box(1m, rise, 1m).paint(casing).rotate(tilt, speed * 1deg, 0deg)
const Planter = sphere(0.1m).paint(glaze)
input mark: Mesh = textMesh(logo, 0.02m, 0.001m)
fn still() -> Mesh {
    if cast { return merge([Fan, Planter, mark]).material(0, fill) }
    return Fan
}
const Still = still().paint(surface)
const Breeze = Still.at(time / 1s * 1m, 0m, 0m)
export Fan to "fan.glb"
export Planter to "planter.glb"
export Still to "still.glb"
export Breeze to "all.glb"
`;

const source = text => new Map([['main.rg', main], ['brief.rg', text]]);
const base = prepare(source(brief));
const decline = { status: 'declined', target: 'Breeze', reason: 'test', candidates: [] };

function proposal(name, value, after) {
  const id = 'brief.rg#' + name;
  const { type, control } = base.program.declarations.get(id);
  const { line, column, length } = control.location;
  const lines = brief.split('\n');
  const offset = lines.slice(0, line - 1).join('\n').length + (line === 1 ? 0 : 1) + column - 1;
  return { status: 'proposed', target: 'Breeze', id, type, name, path: 'brief.rg', value, offset,
    before: brief.slice(offset, offset + length), after, expectedSha256: hash(brief),
    affectedTargets: [...base.targets[id]].reverse(), revision: 'opaque' };
}

test('production rejects any file that does not match the published digest before parsing', () => {
  assert.throws(() => readDirections(Buffer.from('not JSON')), /preregistered/);
  assert.throws(() => readDirections(Buffer.from(JSON.stringify(Array(60).fill(null)))), /preregistered/);
});

test('only aliases and choices are removed, including lists beside comments, brackets and CRLF', () => {
  const stripped = ablate(brief);
  assert.equal(ablate(stripped), stripped);
  assert.ok(stripped.includes('// aliases = ["noise"], choices = []'));
  assert.ok(stripped.includes('description = "aliases = []"'));
  const other = prepare(source(stripped));
  assert.deepEqual(other.values, base.values);
  assert.deepEqual(other.targets, base.targets);
  for (const [id, { control }] of base.program.declarations) {
    if (!control) continue;
    const { aliases, choices, location, ...original } = control;
    const { location: newLocation, ...rest } = other.program.declarations.get(id).control;
    assert.deepEqual(rest, original);
  }
});

test('the overlay rechecks type, value, span and reachability for every proposed literal', () => {
  for (const [name, value, after, expected = value] of [
    ['casing', '#AA00bb', '"#AA00bb"', '#aa00BB'], ['speed', 18, '18'], ['rise', 0.22, '0.22m'],
    ['tilt', -4, '-4deg'], ['glaze', '#001122', '"#001122"'], ['logo', 'B', '"B"'],
    ['time', 5, '5s'], ['cast', false, 'false'], ['fill', 0.32, '0.32', 0.3200000005],
  ]) {
    const answer = proposal(name, value, after);
    const result = score(base, { name, value: expected }, answer);
    assert.ok(result.literal && result.strict, name + ' ' + JSON.stringify(result.checks));
    assert.deepEqual(result.checks.changed, [answer.id]);
    assert.deepEqual(result.checks.collateral, []);
    assert.deepEqual(result.checks.unrequestedTargets, []);
  }
  for (const [name, value, after, expected] of [
    ['logo', 'HELLO', '"HELLO"', 'Hello'], ['fill', 0.32, '0.32', 0.320000002], ['cast', false, 'false', 0],
  ]) {
    const result = score(base, { name, value: expected }, proposal(name, value, after));
    assert.ok(!result.literal && !result.strict);
  }
});

test('a correct name and typed value cannot conceal unsafe or invalid patches', () => {
  const answer = proposal('speed', 18, '18');
  const expected = { name: 'speed', value: 18 };
  for (const change of [
    { target: 'Still' }, { id: 'main.rg#speed' }, { type: 'Float' }, { path: 'main.rg' },
    { expectedSha256: '0'.repeat(64) }, { offset: answer.offset + 1 }, { before: '' },
    { affectedTargets: ['Breeze'] }, { affectedTargets: [...answer.affectedTargets, 'Still'] },
    { after: '19' }, { after: '18deg' }, { after: '999' }, { after: '18, description = "extra"' },
    { after: '18 // unexpected\n' }, { after: undefined },
  ]) {
    const result = score(base, expected, { ...answer, ...change });
    assert.ok(result.literal && !result.strict && result.checks.errors.length, JSON.stringify(change));
  }
  const wrongControl = score(base, expected, proposal('glaze', '#999999', '"#999999"'));
  assert.ok(!wrongControl.literal && !wrongControl.strict);
  assert.deepEqual(wrongControl.checks.errors, []);
  assert.deepEqual(wrongControl.checks.collateral, ['brief.rg#glaze']);
  assert.deepEqual(wrongControl.checks.unrequestedTargets, ['Planter']);
  const unsolicited = score(base, null, answer);
  assert.ok(!unsolicited.literal && !unsolicited.strict);
  assert.deepEqual(unsolicited.checks.collateral, [answer.id]);
});

test('one resolver call per request, no retries, independent start state and failure-preserving totals', () => {
  const expected = { name: 'speed', value: 18 };
  const commands = [expected, null, null, expected, expected, null, null, null].map((expect, i) =>
    ({ id: 'case-' + i, category: 'synthetic', request: 'input-' + i, expect }));
  const good = proposal('speed', 18, '18');
  const replies = [good, decline, good, { ...good, offset: -1 }, proposal('speed', 30, '30'), undefined, 'throw', decline];
  const calls = [];
  const { summary, rows } = measure(commands, base, (...args) => {
    const reply = replies[calls.push(args) - 1];
    if (reply === 'throw') throw new Error('resolver failed');
    return reply;
  });
  assert.deepEqual(calls, commands.map(({ request }) => ['Breeze', request]));
  assert.deepEqual(rows.map(row => row.requestSha256), commands.map(c => hash(c.request)));
  assert.equal(rows[0].checks.overlaySha256, rows[2].checks.overlaySha256);
  assert.equal(rows[6].response.message, 'resolver failed');
  assert.deepEqual(summary, {
    calls: 8, changes: 3, negatives: 5, proposals: 4, literalChanges: 2, strictChanges: 1,
    correctRefusals: 2, literal: 4, strict: 3, wrongProposals: 2, unsolicited: 1,
    wrongOrUnsafe: 3, failedChecks: 1, collateral: 1, errors: 2, firstNs: rows[0].elapsedNs,
    totalNs: rows.reduce((sum, row) => sum + row.elapsedNs, 0),
  });
  const rowsSha256 = hash(json(rows));
  const replay = measure(commands, base, () => assert.fail('verification cannot call the resolver'), { rows, rowsSha256 });
  assert.deepEqual(replay, { summary, rows, rowsSha256 });
});

test('ablation uses two independent source snapshots and replay never calls either resolver', () => {
  const files = source(brief);
  const cases = [{ id: 'synthetic', request: 'synthetic', expect: { name: 'speed', value: 18 } }];
  const calls = [];
  function createResolver(sources) {
    const text = sources.get('brief.rg');
    const answer = proposal('speed', 18, '18');
    answer.offset = text.indexOf('10, min');
    answer.expectedSha256 = hash(text);
    calls.push(text);
    return () => answer;
  }
  const result = compareArms(cases, files, 'main.rg', createResolver);
  assert.deepEqual(calls, [brief, ablate(brief)]);
  assert.equal(files.get('brief.rg'), brief);
  assert.equal(result[0].files['main.rg'], result[1].files['main.rg']);
  assert.notEqual(result[0].files['brief.rg'], result[1].files['brief.rg']);
  assert.deepEqual(result.map(arm => arm.summary.strictChanges), [1, 1]);
  const verify = saved => compareArms(cases, files, 'main.rg', () => assert.fail('verification attempted a live call'), saved);
  assert.deepEqual(verify(result), result);
  assert.throws(() => verify(result.slice(0, 1)));
  const corrupt = structuredClone(result);
  corrupt[1].summary.strictChanges = 0;
  corrupt[0].rows[0].checks.errors.push('invented');
  assert.throws(() => verify(corrupt), /Saved rows changed/);
  corrupt[0].rowsSha256 = hash(json(corrupt[0].rows));
  assert.deepEqual(verify(corrupt), result);
  delete corrupt[0].rows[0].response;
  corrupt[0].rowsSha256 = hash(json(corrupt[0].rows));
  assert.throws(() => verify(corrupt), /Missing observation/);
  const unrelated = new Map(files).set('main.rg', main.replace('box(1m, rise, 1m)', 'box(1m, rise, 1m).paint(surface)'));
  assert.throws(() => compareArms(cases, unrelated, 'main.rg', createResolver));
});

test('the SDK can resolve on the preloaded synthetic project after the disposable sources are gone', () => {
  const files = source(brief);
  files.set('riffglass.json', JSON.stringify({ format: 1, entry: 'main.rg' }));
  files.set('riffglass.lock.json', JSON.stringify({ format: 1, toolchain: '0.1.0', dependencies: [] }));
  const inputs = [
    { id: 'alias', category: 'synthetic', request: 'Set Drop shadows to false', expect: { name: 'cast', value: false } },
    { id: 'literal', category: 'synthetic', request: 'Set speed to 19', expect: { name: 'speed', value: 19 } },
    { id: 'error', category: 'synthetic', request: '', expect: null },
  ];
  const result = compareArms(inputs, files, 'main.rg');
  assert.deepEqual(result.map(({ rows }) => rows.map(row => row.response.status)),
    [['proposed', 'proposed', 'error'], ['declined', 'proposed', 'error']]);
  assert.deepEqual(result.map(arm => arm.summary.strict), [2, 1]);
  const saved = JSON.parse(JSON.stringify(result));
  assert.deepEqual(compareArms(inputs, files, 'main.rg', null, saved), saved);
});

test('the generated project has the preregistered dependencies and accepts an independent literal probe', () => {
  const { entry, files } = fixtureFiles();
  const probe = [{ id: 'probe', category: 'synthetic', request: 'Set speed to 37', expect: { name: 'speed', value: 37 } }];
  for (const { rows } of compareArms(probe, files, entry)) {
    assert.equal(rows[0].strict, true);
    assert.deepEqual(rows[0].checks.affected, ['Breeze', 'Fan', 'Still']);
  }
});
