// Tiny synthetic calibration frames and a generated tone. No renderer or model.
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { version } from '../../../src/api.mjs';
import { takeDigest, renderRecord } from './take.mjs';
import { encodeCycles, sequence, soundtrack, verifyCycles } from './encode.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const frame = i => String(i).padStart(4, '0') + '.png';
const json = data => JSON.stringify(data) + '\n';

function chunk(type, bytes) {
  const out = Buffer.alloc(12 + bytes.length);
  out.writeUInt32BE(bytes.length);
  out.write(type, 4);
  bytes.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
  return out;
}

function calibration(i, w = 72, h = 128) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w);
  header.writeUInt32BE(h, 4);
  header[8] = 8;
  header[9] = 2;
  const stride = w * 3 + 1, pixels = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const color = y >= i && y < i + 8 ? [230, 160, 60] : [25, 65, 115];
    pixels.fill(Buffer.from(color), y * stride + 1, (y + 1) * stride);
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('pHYs', Buffer.alloc(9)), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

function rendered(path, input) {
  const file = join(path, 'performance.json');
  const take = JSON.parse(readFileSync(file));
  take.models = {};
  for (const name of ['face', 'eyes', 'hair', 'brows', 'oral', 'outfit']) {
    const bytes = Buffer.from(name);
    writeFileSync(join(path, name + '.glb'), bytes);
    take.models[name] = { bytes: bytes.length, sha256: hash(bytes) };
  }
  writeFileSync(file, json(take));
  writeFileSync(join(path, 'guides.npz'), 'practice');
  const shot = { name: 'Mira', width: 72, height: 128, frames: 120, fps: 24, seconds: 5, take: takeDigest(path) };
  const recipe = json({ version: 1, shot, capture: hash('test capture') });
  writeFileSync(join(input, 'render.json'), recipe);
  mkdirSync(join(input, '.frames'));
  for (let i = 0; i < 120; ++i) {
    const files = { [frame(i)]: hash(readFileSync(join(input, frame(i)))) };
    writeFileSync(join(input, '.frames', frame(i).replace('.png', '.json')), json({ render: hash(recipe), files }));
  }
}

test('reject changed project, substituted model and frames from a different render', t => {
  const root = temporary(t), { path, main, save } = project(root);
  const input = pictures(root), stills = sequence(input, 72);
  assert.throws(() => renderRecord(path, input, stills), /render.json/);
  rendered(path, input);
  assert.equal(renderRecord(path, input, stills).capture, hash('test capture'));
  save('main.rg', main + '\n');
  assert.throws(() => renderRecord(path, input, stills), /project/);
  save('main.rg', main);
  save('face.glb', 'hair');
  assert.throws(() => renderRecord(path, input, stills), /face.glb/);
  save('face.glb', 'face');
  const file = join(input, '.frames', '0003.json');
  const receipt = JSON.parse(readFileSync(file));
  writeFileSync(file, json({ ...receipt, render: hash('different') }));
  assert.throws(() => renderRecord(path, input, stills), /0003.png/);
});

function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), 'cycles-encoder-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function pictures(root) {
  const input = join(root, 'frames');
  mkdirSync(input);
  for (let i = 0; i < 120; i++) writeFileSync(join(input, frame(i)), calibration(i));
  return input;
}

function project(root, { silent = false } = {}) {
  const path = join(root, 'project');
  mkdirSync(join(path, 'media', 'objects'), { recursive: true });
  const pcm = Buffer.alloc(4 * 240000);
  if (!silent) for (let i = 0; i < 240000; i++) {
    const gain = Math.min(1, i / 2400, (240000 - i) / 2400);
    const sample = Math.round(gain * 4500 * Math.sin(2 * Math.PI * i / 100));
    pcm.writeInt16LE(sample, 4 * i);
    pcm.writeInt16LE(sample, 4 * i + 2);
  }
  const source = hash(pcm);
  const track = Buffer.concat([Buffer.from(json({ format: 'riffglass.media/1', kind: 'audio',
    source, width: 0, height: 0, frames: 0, samples: 240000 })), pcm]);
  const save = (name, data) => writeFileSync(join(path, name), data);
  const media = 'media/objects/' + hash(track) + '.rgmedia';
  save(media, track);
  save('riffglass.json', json({ format: 1, name: 'Test', entry: 'main.rg' }));
  save('riffglass.lock.json', json({ format: 1, toolchain: version, dependencies: [] }));
  save('speech.json', json({ sha256: source, samples: 240000, sampleRate: 48000 }));
  save('performance.json', json({ audio: source, frames: 120, fps: 24 }));
  const main = 'input voice: Media = mediaFile("' + media + '")\n' +
    'video Mira { sequence [card("Test", "Tone", 5s).narrate(voice, at = 0s)] }\n' +
    'export Mira to "test.mp4" at 24fps\n';
  save('main.rg', main);
  return { path, main, save, pcm };
}

test('require the exact frame sequence, size, integrity and unchanged bytes', t => {
  const input = pictures(temporary(t));
  const last = join(input, frame(119));
  const checked = sequence(input, 72);
  assert.ok(checked.png(119).length < readFileSync(last).length);
  assert.throws(() => sequence(input), /540×960/);
  assert.throws(() => sequence(input, 73), /divisible/);
  const extra = join(input, frame(120));
  writeFileSync(extra, calibration(120));
  assert.throws(() => sequence(input, 72), /Unexpected.*0120/);
  unlinkSync(extra);
  unlinkSync(last);
  assert.throws(() => sequence(input, 72), /Missing.*0119/);
  writeFileSync(last, calibration(118));
  assert.throws(() => checked.png(119), /changed.*0119/);
  writeFileSync(last, calibration(119, 74, 128));
  assert.throws(() => sequence(input, 72), /72×128.*0119/);
  const corrupt = calibration(119);
  corrupt[corrupt.length - 15] ^= 1;
  writeFileSync(last, corrupt);
  assert.throws(() => sequence(input, 72), /PNG.*0119/);
});

test('reject stale narration, changed SDK timing, altered audio and silence', t => {
  const { path, main, save } = project(temporary(t));
  save('main.rg', main.replace('5s)', '4s)'));
  assert.throws(() => soundtrack(path), /120 frames/);
  save('main.rg', main.replace('at = 0s', 'at = 0s, gain = 0.5'));
  assert.throws(() => soundtrack(path), /sample for sample/);
  save('main.rg', main);
  save('speech.json', json({ sha256: '0'.repeat(64), sampleRate: 48000, samples: 240000 }));
  assert.throws(() => soundtrack(path), /same five-second take/);
  const silence = project(temporary(t), { silent: true });
  assert.throws(() => soundtrack(silence.path), /non-silent/);
});

test('encode and decode all 120 frames, preserving the SDK stereo master', async t => {
  const root = temporary(t), { path, pcm } = project(root);
  const input = pictures(root), output = join(root, 'delivery');
  rendered(path, input);
  const result = await encodeCycles(path, input, output, 72);
  const { video, audio, sha256 } = result.verification;
  assert.equal(sha256, hash(readFileSync(result.output)));
  assert.deepEqual([video.frames, video.rate, video.width, video.height], [120, '24', 72, 128]);
  assert.deepEqual([video.codec, video.pixelFormat, video.color, video.rangeMode], ['h264', 'yuv420p', 'bt709', 'limited']);
  assert.deepEqual([audio.rate, audio.channels, audio.samples, audio.comparedSamples], [48000, 2, 240000, 240000]);
  assert.ok(audio.decodedSamples >= 240000 && audio.decodedSamples <= 241024);
  assert.ok(Math.abs(audio.containerSamples - 240000) <= 48 && audio.snrDb >= 10);
  assert.equal(readFileSync(result.audio).subarray(44).equals(pcm), true);
  const { packets, renderer, frameDigest } = JSON.parse(readFileSync(result.report));
  assert.equal(renderer.backend, 'cycles');
  assert.equal(renderer.stereoPcm16, hash(pcm));
  const checked = sequence(input, 72);
  assert.equal(renderer.sourceFrameDigest, checked.sourceFrameDigest);
  assert.equal(packets.length, 120);
  assert.equal(new Set(packets.map(p => p.sha256)).size, 120);
  assert.equal(frameDigest, hash(Array.from({ length: 120 }, (_, i) => hash(checked.png(i))).join('')));
  await assert.rejects(encodeCycles(path, input, output, 72), /new output/);
  const verified = await verifyCycles(path, input, output, 72);
  assert.equal(verified.verification.sha256, sha256);
  writeFileSync(join(input, frame(34)), calibration(35));
  await assert.rejects(verifyCycles(path, input, output, 72), /does not match this project/);
  writeFileSync(join(input, frame(34)), calibration(34));
  const changed = readFileSync(result.audio);
  changed[50] ^= 1;
  writeFileSync(result.audio, changed);
  await assert.rejects(verifyCycles(path, input, output, 72), /SHA-256 mismatch/);
});
