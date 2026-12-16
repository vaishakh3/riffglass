// Offline cross-check of the Second Bell transcripts and review frames.
// node benchmarks/second-bell/recount.mjs OBSERVED --tokens TOKENIZER_DIRECTORY
// Checks logged revisions and fingerprints. Raw games, recordings and renders are unnecessary.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { crc32, inflateSync } from 'node:zlib';

const { positionals, values } = parseArgs({ allowPositionals: true, options: { tokens: { type: 'string' } } });
assert(positionals.length === 1 && values.tokens, 'Usage: node recount.mjs OBSERVED --tokens TOKENIZER_DIRECTORY');
const modulePath = resolve(values.tokens, 'node_modules/js-tiktoken');
const pkg = JSON.parse(readFileSync(join(modulePath, 'package.json')));
assert.equal(pkg.name, 'js-tiktoken');
assert.equal(pkg.version, '1.0.21');
const encoder = createRequire(import.meta.url)(modulePath).getEncoding('o200k_base');
const read = name => readFileSync(join(positionals[0], name));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const report = JSON.parse(read('report.json'));
const path = 'main.rg', target = 'SecondBell', shots = ['paddle', 'buoy', 'bridge', 'quay'];
const edits = [
  { request: 'Set bridge light to turquoise', key: 'bridgeLight', from: '#ff773a', to: '#24e4d2', shot: 'bridge' },
  { request: 'Set opening roll to −6 degrees', key: 'openingRoll', from: 3, to: -6, shot: 'paddle' },
  { request: 'Set quay light to apricot', key: 'quayLight', from: '#65a9ff', to: '#ff9657', shot: 'quay' },
];
assert.deepEqual(report.edits, edits);
assert.equal(report.refusal, 'Set opening roll to 90 degrees');
assert.equal(report.environment.tokenizer, 'js-tiktoken@1.0.21/o200k_base');
assert.deepEqual(report.runs.map(run => run.mode), ['english', 'file']);

function count(value) {
  const text = JSON.stringify(value);
  return { bytes: Buffer.byteLength(text), tokens: encoder.encode(text).length };
}

function sum(calls) {
  const add = field => calls.reduce((total, call) => total + field(call), 0);
  const costs = side => ({ bytes: add(c => c[side].bytes), tokens: add(c => c[side].tokens) });
  const request = costs('request'), reply = costs('reply');
  const total = { bytes: request.bytes + reply.bytes, tokens: request.tokens + reply.tokens };
  return { calls: calls.length, request, reply, total, pngBytes: add(c => c.pngBytes ?? 0) };
}

// Walk the prescribed calls in order. Derive the groups and costs before comparing the report.
function transcript(run) {
  const [{ catalog }, ...rows] = read(run.mode + '.jsonl').toString().trim().split('\n').map(JSON.parse);
  const calls = [];
  function call(group, tool, args, failed = false) {
    const n = calls.length + 1, label = run.mode + ' call ' + n;
    const request = rows[2 * n - 2], { output } = rows[2 * n - 1];
    assert.deepEqual(request, { n, group, input: { name: 'riffglass_' + tool, arguments: args } }, label);
    assert.deepEqual(rows[2 * n - 1], { n, output }, label);
    assert.equal(output.ok, !failed, label);
    assert.equal(output.diagnostics.length, Number(failed), label);
    calls.push({ n, group, tool, request: count(request.input), reply: count(output) });
    return failed ? output.diagnostics[0] : output.data;
  }
  function finish() {
    assert.equal(rows.length, calls.length * 2);
    assert.deepEqual(run.calls, calls);
    assert.deepEqual(run.catalog, count(catalog));
    const groups = Object.fromEntries(Object.entries(Object.groupBy(calls, c => c.group)).map(([k, v]) => [k, sum(v)]));
    const matched = sum(calls.filter(c => c.group !== 'safety')), all = sum(calls);
    assert.deepEqual({ groups, matched, all }, { groups: run.groups, matched: run.matched, all: run.all });
    return { groups, matched, all };
  }
  return { call, calls, catalog, finish, run };
}

const [english, file] = report.runs.map(transcript);
assert.deepEqual(english.catalog, file.catalog);
assert.equal(english.catalog.length, 12);
assert.deepEqual(english.run.states, file.run.states);
assert.equal(english.run.states.length, 4);
function both(group, tool, args) {
  const result = english.call(group, tool, args);
  assert.deepEqual(file.call(group, tool, args), result);
  return result;
}

// The layout encoder emits non-interlaced RGBA8 rows with filter 0.
function pixels(png) {
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(8), 13);
  assert.equal(png.readUInt32BE(16), 160);
  assert.equal(png.readUInt32BE(20), 90);
  assert.deepEqual([...png.subarray(24, 29)], [8, 6, 0, 0, 0]);
  const data = [], tags = [];
  for (let start = 8; start < png.length;) {
    const end = start + 8 + png.readUInt32BE(start);
    const tag = png.toString('latin1', start + 4, start + 8);
    assert.equal(crc32(png.subarray(start + 4, end)), png.readUInt32BE(end));
    tags.push(tag);
    if (tag === 'IDAT') data.push(png.subarray(start + 8, end));
    start = end + 4;
  }
  assert.deepEqual(tags, ['IHDR', 'sRGB', 'IDAT', 'IEND']);
  const raw = inflateSync(Buffer.concat(data), { maxOutputLength: 90 * 641 });
  assert.equal(raw.length, 90 * 641);
  for (let offset = 0; offset < raw.length; offset += 641) assert.equal(raw[offset], 0);
  return raw;
}

const previous = {}, changes = [];
function review(stage, fingerprint) {
  const images = {}, changed = [];
  for (const [index, shot] of shots.entries()) {
    const frame = 12 + index * 24, name = stage + '-' + frame + '.png';
    const png = read('english-reviews/' + name);
    assert(png.equals(read('file-reviews/' + name)), 'Different review images for ' + name);
    const raw = pixels(png), sha256 = hash(png);
    const args = { target, frame, width: 160, height: 90, quality: 'layout' };
    const output = both('review', 'preview_frame', { ...args, fingerprint });
    assert.deepEqual(output, { ...args, time: (2 * index + 1) + '/2', sha256 });
    let changedPixels = null;
    if (stage > 0) {
      changedPixels = 0;
      for (let y = 0; y < 90; y++) for (let x = 0; x < 160; x++) {
        const i = y * 641 + 1 + x * 4;
        if (raw.readUInt32BE(i) !== previous[shot].readUInt32BE(i)) changedPixels++;
      }
      if (changedPixels) {
        changed.push(shot);
        changes.push({ stage, shot, frame, changedPixels });
      }
    }
    previous[shot] = raw;
    images[shot] = sha256;
    for (const log of [english, file]) {
      Object.assign(log.calls.at(-1), { frame, pngBytes: png.length, sha256, changedPixels, file: name });
    }
  }
  assert.deepEqual(changed, stage ? [edits[stage - 1].shot] : []);
  return { images, changed };
}

// Reconstruct each whole-file proposal independently from the single source read.
function preview(group, { key, from, to, request }, source, fingerprint) {
  const type = typeof from === 'string' ? 'String' : 'Angle';
  const literal = value => type === 'String' ? JSON.stringify(value) : value + 'deg';
  const prefix = 'const ' + key + ': ' + type + ' = control(';
  const offset = source.indexOf(prefix) + prefix.length, before = literal(from), after = literal(to);
  assert(offset >= prefix.length && offset === source.lastIndexOf(prefix) + prefix.length);
  assert(source.startsWith(before + ',', offset));
  const text = source.slice(0, offset) + after + source.slice(offset + before.length);
  const expectedSha256 = hash(source), sha256 = hash(text), id = path + '#' + key;
  const args = { path, target, mode: 'file', text, expectedSha256 };
  const proposed = file.call(group, 'patch_preview', args);
  const previewFingerprint = proposed.fingerprint;
  assert.match(previewFingerprint, /^[a-f0-9]{64}$/);
  assert.notEqual(previewFingerprint, fingerprint);
  assert.deepEqual(proposed, { path, target, previousSha256: expectedSha256, sha256, applied: false,
    reachable: true, fingerprint: previewFingerprint, type: 'Video', frames: 96, fps: '24' });
  const control = english.call(group, 'control_preview', { target, request, fingerprint });
  const { revision } = control.apply;
  assert.match(revision, /^[a-f0-9]{64}$/);
  const apply = { target, id, value: to, expectedSha256, revision, fingerprint, previewFingerprint };
  assert.deepEqual(control, { status: 'proposed', path, affectedTargets: [target], apply, patch: { offset, before, after } });
  return { english: apply, file: { ...args, previewFingerprint }, proposed };
}

const project = both('discovery', 'project', {});
assert.equal(project.entry, path);
let check = both('discovery', 'check', { target });
const initial = file.call('source', 'source_read', { path });
let source = initial.text;
assert.deepEqual(initial, { path, text: source, sha256: hash(source) });
assert.equal(project.files.find(f => f.path === path).sha256, hash(source));
assert.equal(report.inputs[path], hash(source));
const fingerprints = new Set();
let stale;
for (let stage = 0; stage <= edits.length; stage++) {
  const { fingerprint } = check, state = english.run.states[stage];
  assert.equal(check.target, target);
  assert.equal(check.type, 'Video');
  assert.equal(check.frames, 96);
  assert.equal(check.fps, '24');
  assert.equal(check.controls.length, edits.length);
  assert.deepEqual(check.revisions, { [path]: hash(source) });
  assert.deepEqual(check.shots, shots.map((name, i) => ({ name, range: [24 * i, 24 * (i + 1)] })));
  assert.deepEqual(Object.fromEntries(check.controls.map(c => [c.id, c.value])),
    Object.fromEntries(edits.map((e, i) => [path + '#' + e.key, i < stage ? e.to : e.from])));
  assert.match(fingerprint, /^[a-f0-9]{64}$/);
  fingerprints.add(fingerprint);
  assert.equal(fingerprints.size, stage + 1);
  assert.equal(state.revision, hash(source));
  assert.equal(state.fingerprint, fingerprint);
  // Compare the published metadata digest. The raw WAV, take and assets are outside this check.
  assert.equal(state.constantsSha256, hash(JSON.stringify(report.unchanged)));
  assert.deepEqual(review(stage, fingerprint), { images: state.images, changed: state.changed });
  if (stage === edits.length) break;
  if (stage === 0) stale = preview('safety', edits[2], source, fingerprint);
  if (stage === 2) {
    const declined = english.call('safety', 'control_preview', { target, request: report.refusal, fingerprint });
    assert.equal(declined.status, 'declined');
    assert(!('apply' in declined));
    assert.deepEqual(declined, english.run.declined);
    for (const [log, tool] of [[english, 'control_apply'], [file, 'patch_apply']]) {
      const conflict = log.call('safety', tool, stale[log.run.mode], true);
      assert(['RG411', 'RG426'].includes(conflict.code));
      assert.deepEqual(conflict, log.run.conflict);
    }
    assert.deepEqual(both('safety', 'check', { target }), check);
  }
  const next = preview('preview', edits[stage], source, fingerprint);
  const { id, value, previewFingerprint } = next.english;
  source = next.file.text;
  assert.deepEqual(english.call('apply', 'control_apply', next.english),
    { applied: true, path, sha256: hash(source), target, id, value, fingerprint: previewFingerprint });
  assert.deepEqual(file.call('apply', 'patch_apply', next.file), { ...next.proposed, applied: true });
  check = both('recheck', 'check', { target });
  assert.equal(check.fingerprint, previewFingerprint);
}

const totals = { english: english.finish(), file: file.finish() };
const saved = key => totals.file.matched.total[key] - totals.english.matched.total[key];
console.log(JSON.stringify({
  catalog: count(english.catalog), ...totals,
  matchedSavings: { bytes: saved('bytes'), tokens: saved('tokens') },
  equalStates: fingerprints.size, equalPngs: fingerprints.size * shots.length, changes,
}, null, 2));
