// Measure the editable project and exercise its actual SDK paths.
// Run with Node --expose-gc to keep a long control audit within a small heap.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import validator from 'gltf-validator';
import { openProject } from '../../src/api.mjs';

const [dir, option] = process.argv.slice(2);
if (!dir || process.argv.length > 4 || (option !== undefined && option !== '--preview')) {
  throw Error('Use node --expose-gc benchmarks/presenter/check.mjs PROJECT [--preview]');
}
const root = resolve(dir);
const bytes = name => readFileSync(resolve(root, name));
const json = name => JSON.parse(bytes(name));
const hash = data => createHash('sha256').update(data).digest('hex');
const recorded = json('performance.json');
const speech = json('speech.json');
const source = hash(bytes('main.rg'));
const models = Object.keys(recorded.models).sort();
assert.deepEqual(models, ['brows', 'eyes', 'face', 'hair', 'oral', 'outfit']);
const mediaSource = /input voice: Media = mediaFile\("media\/objects\/([a-f0-9]{64})\.rgmedia"\)/.exec(bytes('main.rg').toString());
assert.ok(mediaSource, 'Missing voice declaration');
const mediaHash = mediaSource[1];
const track = bytes('media/objects/' + mediaHash + '.rgmedia');
assert.equal(hash(track), mediaHash);
const metadataEnd = track.indexOf(10);
assert.deepEqual(JSON.parse(track.subarray(0, metadataEnd)), {
  format: 'riffglass.media/1', kind: 'audio', source: speech.sha256,
  width: 0, height: 0, frames: 0, samples: 240000,
});
const pcm = track.subarray(metadataEnd + 1);
assert.equal(pcm.length, 4 * speech.samples);
assert.equal(recorded.audio, speech.sha256);

async function checkAsset(asset, label) {
  const { issues, info } = await validator.validateBytes(asset, { maxIssues: 32 });
  const { numErrors, numWarnings, numInfos, messages } = issues;
  assert.equal(numErrors, 0, label + ' ' + JSON.stringify(messages));
  assert.equal(numWarnings, 0, label + ' ' + JSON.stringify(messages));
  return { sha256: hash(asset), bytes: asset.length, triangles: info.totalTriangleCount,
    errors: numErrors, warnings: numWarnings, info: numInfos,
    notes: [...new Set(messages.map(item => item.code))] };
}
const assets = {};
for (const model of models) {
  const report = await checkAsset(bytes(model + '.glb'), model);
  const { sha256, triangles, bytes: length } = report;
  assert.deepEqual({ sha256, triangles, bytes: length }, recorded.models[model]);
  assets[model] = report;
}
const triangles = Object.values(assets).reduce((n, item) => n + item.triangles, 0);
const project = openProject(root);
const sheet = project.controlSheet('Mira');
const keys = sheet.rows.map(row => row[0]).sort();
assert.deepEqual(keys, ['breathAmplitude', 'eyeContact', 'headSway', 'smileAmount'].map(id => 'main.rg#' + id));
const choose = value => ({ sheetRevision: sheet.sheetRevision, selection: ['main.rg#smileAmount', value] });
assert.equal(project.proposeControl('Mira', choose(8)).status, 'declined');
const width = 144, height = 256;
// Release the original timeline before the two versions built for a draft.
function checkFilm() {
  const film = project.film('Mira');
  assert.deepEqual([film.frames, film.fps, film.seconds], [120, 24, 5]);
  assert.equal(recorded.frames, film.frames);
  assert.equal(recorded.fps, film.fps);
  const { sampleRate, left, right } = film.sound();
  assert.deepEqual([sampleRate, left.length, right.length], [48000, 240000, 240000]);
  const active = sample => Math.abs(sample) > .001;
  const first = left.findIndex(active), last = left.findLastIndex(active);
  assert.ok(first >= 0 && last > first);
  const phones = speech.phones.filter(p => !['sil', 'pau', 'sp'].includes(p.phone));
  assert.ok(Math.abs(first - phones[0].startSample) <= sampleRate / film.fps);
  assert.ok(left.every((x, i) => Number.isFinite(x) && Number.isFinite(right[i])));
  for (const [channel, data] of [left, right].entries()) {
    const mismatch = data.findIndex((n, i) => n * 32768 !== pcm.readInt16LE(i * 4 + channel * 2));
    assert.equal(mismatch, -1, 'Film changed the input samples on channel ' + channel);
  }
  const sound = { mediaHash, stereoPcm16: hash(pcm), sampleRate, samplePairs: left.length, first, last, firstPhone: phones[0].startSample,
    leftFloat32: hash(new Uint8Array(left.buffer)), rightFloat32: hash(new Uint8Array(right.buffer)) };
  const frames = [];
  for (const frame of [104, 0, 14, 27, 40, 104]) {
    globalThis.gc?.();
    const pixels = film.frame(frame, width, height).pixels;
    frames.push({ frame, rgba: hash(Uint8Array.from(pixels)) });
  }
  assert.deepEqual(frames[0], frames.at(-1));
  assert.equal(new Set(frames.map(({ rgba }) => rgba)).size, 5);
  return { sound, frames };
}

const { sound, frames } = checkFilm();
let preview;
if (option === '--preview') {
  globalThis.gc?.();
  const closed = recorded.closedLipFrames[0];
  const smile = [104, 110, 115, 119].find(index => !recorded.closedLipFrames.includes(index));
  assert.ok(smile !== undefined, 'No open smile at the end of this performance');
  const indices = closed === undefined ? [smile] : [closed, smile];
  const draft = project.previewControl('Mira', choose(0), {
    size: width + 'x' + height, frames: indices, compare: true,
  });
  assert.equal(draft.status, 'proposed', draft.reason);
  const { changedPixels } = draft.comparison;
  if (closed !== undefined) assert.equal(changedPixels[0], 0, 'Smile edit broke lip contact');
  assert.ok(changedPixels.at(-1) > 0, 'Smile edit has no effect');
  preview = { control: draft.id, value: 0, frames: indices, changedPixels };
}
for (const model of models) assert.equal(hash(bytes(model + '.glb')), assets[model].sha256);
assert.equal(hash(bytes('main.rg')), source);
assert.equal(json('speech.json').sha256, recorded.audio);
assert.equal(hash(bytes('media/objects/' + mediaHash + '.rgmedia')), mediaHash);
console.log(JSON.stringify({ format: 'riffglass.mira-audit/1', source, assets, triangles, sound, sheet,
  samples: { width, height, frames }, preview }, null, 2));
