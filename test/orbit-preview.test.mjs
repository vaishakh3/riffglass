import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { composeModel, openProject } from 'riffglass';
import { initializeProject } from '../src/templates.mjs';

const shot = 'detail', part = 'copy2/tab', size = '144x256';
const control = 'main.rg#start_detail', margin = 0.14;
const frames = [2, 3, 4, 5];
const framing = { shot, part, size, subject: 'product', margin, clearance: 0.05 };

// Two archive tabs sit 0.5 m apart. A wide rail conceals the right tab
// during the negative sweep. The opening shot has the same initial angle.
function rack(start = 10) {
  return composeModel({
    fps: 4, aspect: 144 / 256,
    parts: [
      { id: 'tab', shape: 'box', size: [0.1, 0.2, 0.04], row: { count: 2, gap: 0.4 },
        at: [0, 0.3, 0], color: '#4fbeaa' },
      { id: 'rail', shape: 'box', size: [0.5, 0.55, 0.04], at: [0.25, 0.3, 0.26], color: '#381f67' },
    ],
    shots: [
      { id: 'open', duration: 0.5, start: 10, yaw: 20 },
      { id: shot, part, duration: 1, start, yaw: -20, elevation: 6, padding: margin },
      { id: 'close', duration: 0.5, start: -90, yaw: 12 },
    ],
  });
}

function setup(t, start = 10) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-orbit-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const file = join(root, 'main.rg'), source = rack(start);
  writeFileSync(file, source);
  const sdk = openProject(root), { sheetRevision } = sdk.controlSheet('Film');
  const request = { shot, part, control, sheetRevision, size, limit: 180 };
  const files = () => readdirSync(root).sort().map(name => [name, readFileSync(join(root, name))]);
  return { root, file, source, sdk, request, files };
}

function declined(result) {
  assert.equal(result.status, 'declined');
  assert.ok(typeof result.reason === 'string' && result.reason.trim());
  for (const key of ['offset', 'before', 'after', 'revision', 'apply', 'inspection', 'comparison']) {
    assert.ok(!(key in result), key);
  }
}

test('choose a start by the worst frame of the exact tab, then reproduce the ordinary control preview', t => {
  const { sdk, request, source, files } = setup(t);
  const before = files();
  const { search, ...preview } = sdk.previewOrbit('Film', request);
  assert.equal(preview.status, 'proposed');
  const { trials, winner } = search;
  assert.deepEqual(trials.map(t => t.offset), [0, -30, 30, -60, 60, -90, 90, -120, 120, -150, 150, -180]);
  assert.deepEqual(trials[0].samples, sdk.film('Film').framing(framing).samples);
  for (const trial of trials) {
    assert.equal(trial.start, 10 + trial.offset);
    assert.deepEqual(trial.samples.map(s => s.frame), frames);
  }
  // The neighbouring tab blocks just one intermediate frame. Checking
  // the endpoints alone would admit this angle.
  const side = trials.find(t => t.offset === -90);
  assert.deepEqual(side.samples.map(s => s.flags), [[], [], ['blocked'], []]);
  assert.equal(side.eligible, false);
  const best = trials[winner];
  assert.equal(best.start, 160);
  assert.ok(best.eligible && trials.find(t => t.offset === -60).eligible);
  const minimum = t => Math.min(...t.samples.map(s => s.subject.visible));
  assert.ok(trials.every(t => !t.eligible || t === best || minimum(t) < minimum(best)));
  assert.deepEqual(best.samples, setup(t, best.start).sdk.film('Film').framing(framing).samples);
  assert.deepEqual(preview, sdk.previewControl('Film', {
    sheetRevision: request.sheetRevision, selection: [control, best.start],
  }, { frames, size, compare: true, subject: 'product', part, margin }));
  const { offset, before: prior, after } = preview;
  assert.equal(source.slice(offset, offset + prior.length), prior);
  assert.equal(source.slice(0, offset) + after + source.slice(offset + prior.length), rack(best.start));
  assert.deepEqual(files(), before);
});

test('distinguish a blocked short search from a shot already clear at its saved start', t => {
  const hidden = setup(t), clear = setup(t, 160);
  const before = hidden.files(), other = clear.files();
  const limited = hidden.sdk.previewOrbit('Film', { ...hidden.request, limit: 30 });
  declined(limited);
  assert.deepEqual(limited.search.trials.map(t => t.offset), [0, -30, 30]);
  for (const trial of limited.search.trials) for (const { subject } of trial.samples) {
    assert.ok(subject.potential >= 4 && subject.visible === 0);
    assert.deepEqual(subject.blockers, [{ object: 'product', part: 'rail', count: subject.potential }]);
  }
  const unchanged = clear.sdk.previewOrbit('Film', clear.request);
  declined(unchanged);
  assert.equal(unchanged.search.trials.length, 1);
  assert.ok(unchanged.search.trials[0].samples.every(s => !s.flags.length));
  assert.deepEqual(hidden.files(), before);
  assert.deepEqual(clear.files(), other);
});

test('reject a different cut, sweep or copy and a stale sheet without writing', t => {
  const { sdk, request, source, root, file, files } = setup(t);
  const before = files();
  for (const change of [{ control: 'main.rg#start_open' }, { control: 'main.rg#yaw_detail' }, { part: 'copy1/tab' }]) {
    declined(sdk.previewOrbit('Film', { ...request, ...change }));
  }
  assert.deepEqual(files(), before);
  writeFileSync(file, source + '// another editor\n');
  const revised = files();
  declined(sdk.previewOrbit('Film', request));
  declined(openProject(root).previewOrbit('Film', request));
  assert.deepEqual(files(), revised);
});

test('refuse untrusted request shapes, oversize, nonnumeric or imprecise choices before sampling', t => {
  const { sdk, request, files } = setup(t);
  const before = files();
  const touched = () => assert.fail('Untrusted code ran');
  for (const invalid of [null, false, [], Object.create(request), Object.assign(Object.create(null), request),
    new Proxy(request, { get: touched, ownKeys: touched, getPrototypeOf: touched }),
    { ...request, get part() { return touched(); } },
    { ...request, [Symbol()]: 'unknown' }, { ...request, apply: true },
    ...['149x256', '56x100', '480x854', '256x144', '', 144, new String(size)].map(size => ({ ...request, size })),
    ...[null, -1, 181, 30.5, NaN, Infinity, '180'].map(limit => ({ ...request, limit })),
    { ...request, part: 'tab' }, { ...request, shot: 'detail ' }, { ...request, sheetRevision: '0'.repeat(64) }]) {
    const result = sdk.previewOrbit('Film', invalid);
    declined(result);
    assert.equal(result.search, undefined);
  }
  const zero = sdk.previewOrbit('Film', { ...request, limit: 0 });
  declined(zero);
  assert.deepEqual(zero.search.trials.map(t => t.offset), [0]);
  assert.deepEqual(files(), before);
});

test('reject transparency anywhere in the assembly and limit work before probing long shots', t => {
  const { source, root, file, request } = setup(t);
  for (const [text, reason] of [
    [source.replace('.namedPart("rail")', '.opacity(0.5).namedPart("rail")'), /opaque/],
    [source.replace('.namedPart("rail")', '.glass(0.01m).namedPart("rail")'), /opaque/],
    [source.replace('at 4fps', 'at 49fps'), /48 frames/],
  ]) {
    writeFileSync(file, text);
    const sdk = openProject(root);
    const result = sdk.previewOrbit('Film', { ...request, sheetRevision: sdk.controlSheet('Film').sheetRevision });
    declined(result);
    assert.match(result.reason, reason);
    assert.deepEqual(result.search.trials.map(t => t.samples), [[]]);
    assert.equal(readFileSync(file, 'utf8'), text);
  }
});

test('all frames count beyond the eight pictured, positive half turn allowed when negative is out of range', t => {
  const { source, root, file, request } = setup(t);
  const text = source.replace('at 4fps', 'at 10fps')
    .replace('control(10deg, min = -3600deg, max = 3600deg, step = 1deg, label = "detail start"',
      'control(10deg, min = 10deg, max = 190deg, step = 1deg, label = "detail start"');
  writeFileSync(file, text);
  const sdk = openProject(root);
  const result = sdk.previewOrbit('Film', { ...request, sheetRevision: sdk.controlSheet('Film').sheetRevision });
  assert.equal(result.status, 'proposed');
  assert.deepEqual(result.search.trials.map(t => t.offset), [0, 30, 60, 90, 120, 150, 180]);
  assert.ok(result.search.trials.every(t => t.samples.length === 10));
  const selected = [5, 6, 8, 9, 10, 11, 13, 14];
  for (const sheet of [result.inspection, result.comparison.saved]) {
    assert.deepEqual(sheet.report.tiles.map(t => t.frame), selected);
  }
  assert.equal(readFileSync(file, 'utf8'), text);
});
