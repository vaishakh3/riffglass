import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { openProject, version } from '../../../src/api.mjs';
import { encodeCycles } from '../cycles/encode.mjs';
import { takeDigest } from '../cycles/take.mjs';
import { pack } from './pack.mjs';
import { attach } from './proxy.mjs';
import { renderProxy } from './render-proxy.mjs';
import { attachStudio } from './studio.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const save = (path, value) => writeFileSync(path, JSON.stringify(value));
const read = path => JSON.parse(readFileSync(path));

// A small skinned block stands in for the live scene. Synthetic media,
// model digests and receipts exercise the real adapter without a renderer.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'studio test '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const site = join(root, 'site'), project = join(root, 'source');
  const delivery = join(root, 'cycles'), frames = join(root, 'frames');
  mkdirSync(join(project, 'media', 'objects'), { recursive: true });
  const pcm = Buffer.alloc(240000 * 4);
  for (let i = 0; i < 240000; i++) {
    const sample = Math.round(4100 * Math.sin(2 * Math.PI * i / 100));
    pcm.writeInt16LE(sample, i * 4);
    pcm.writeInt16LE(sample, i * 4 + 2);
  }
  const source = hash(pcm);
  const header = { format: 'riffglass.media/1', kind: 'audio', source, width: 0, height: 0, frames: 0, samples: 240000 };
  const media = Buffer.concat([Buffer.from(JSON.stringify(header) + '\n'), pcm]);
  const voice = 'media/objects/' + hash(media) + '.rgmedia';
  writeFileSync(join(project, voice), media);
  save(join(project, 'riffglass.json'), { format: 1, entry: 'main.rg' });
  save(join(project, 'riffglass.lock.json'), { format: 1, toolchain: version, dependencies: [] });
  save(join(project, 'speech.json'), { line: 'Calibration', sha256: source, samples: 240000, sampleRate: 48000 });
  const models = {};
  for (const name of ['brows', 'eyes', 'face', 'hair', 'oral', 'outfit']) {
    writeFileSync(join(project, name + '.glb'), name);
    models[name] = { bytes: name.length, sha256: hash(name) };
  }
  save(join(project, 'performance.json'), { models, audio: source, fps: 24, frames: 120 });
  writeFileSync(join(project, 'guides.npz'), 'test');
  writeFileSync(join(project, 'main.rg'), `input voice: Media = mediaFile("${voice}")
const origin = point3(0m, 0m, 0m)
const rig = skeleton([joint("base", origin)])
const turn = jointMotion(5s, [jointKey(0s, "base"), jointKey(5s, "base", roll = 12deg)])
const block = box(0.4m, 0.5m, 0.2m).skinned(rig).withClip("turn", turn)
const actor = object3d("stand", block, origin).playing("turn")
const front = perspective(point3(0m, 0m, 4m), origin, 28deg)
const shot = scene3d([actor], front, "#383838").lit(point3(0m, 4m, 3m))
video Mira { sequence [sceneShot(shot, 5s).narrate(voice, at = 0s)] }
export Mira to "mira.mp4" at 24fps
`);
  pack(project, site);
  const config = join(site, 'config.json');
  const original = read(config);
  assert.equal(original.performer, 'mira'); // No performer key on legacy projects.
  const run = () => attachStudio(site, project, frames, delivery);
  async function reject(error) {
    const before = readFileSync(config);
    await assert.rejects(run(), error);
    assert.deepEqual(readFileSync(config), before);
    assert.equal(existsSync(join(site, 'studio.mp4')), false);
    assert.equal(readdirSync(site).some(name => name.startsWith('.studio-')), false);
  }
  return { root, site, project, frames, delivery, config, original, run, reject };
}

test('reject incomplete manifests, different live takes and altered players before decoding', async t => {
  const { site, frames, delivery, config, original, reject } = fixture(t);
  mkdirSync(join(frames, '.frames'), { recursive: true });
  const build = join(delivery, 'build');
  mkdirSync(build, { recursive: true });
  const archive = join(build, 'cycles.video.manifest.json');
  for (const name of ['cycles.wav', 'cycles.mp4']) writeFileSync(join(build, name), 'stub');
  const profile = {
    target: 'Mira', kind: 'presenter-stream', width: 540, height: 960, frames: 120, rate: '24',
    range: [0, 120], renderer: { backend: 'cycles' },
    video: { codec: 'h264', pixelFormat: 'yuv420p', premultiply: false, range: 'limited',
      primaries: 'bt709', transfer: 'bt709', matrix: 'bt709' },
    mix: { kind: 'wave-pcm-s16le', videoAudioCodec: 'aac-lc', sampleRate: 48000, channels: 2, sampleRange: [0, 240000] },
    packets: Array.from({ length: 120 }, (_, frame) => ({ frame, bytes: 144, sha256: hash(String(frame)) })),
  };
  const outputs = {
    'cycles.mp4': { sha256: hash('stub'), size: 4 },
    'cycles.wav': { sha256: original.wavSha256, size: 960044 },
  };
  const good = { profile, format: 'riffglass.artifacts/1', target: 'Mira', toolchain: version, outputs };
  for (const edit of [{ width: 541 }, { height: 768 }, { renderer: { backend: 'software' } },
    { frames: 119 }, { rate: '25' }, { range: [1, 121] }, { mix: { ...profile.mix, sampleRange: [1, 240001] } }]) {
    save(archive, { ...good, profile: { ...profile, ...edit } });
    await reject(/Cycles presenter delivery/);
  }
  save(archive, { ...good, outputs: { ...outputs, '../unexpected': {} } });
  await reject(/Cycles presenter delivery/);
  save(archive, good);
  const dangling = join(site, 'studio.mp4');
  symlinkSync(join(site, 'missing'), dangling);
  await reject(/already attached/);
  rmSync(dangling);
  save(config, { ...original, wavSha256: hash('other voice') });
  await reject(/soundtrack/);
  save(config, { ...original, fingerprint: hash('other project') });
  await reject(/fingerprint/);
  save(config, { ...original, proxy: '../native.mp4', proxySha256: hash('elsewhere') });
  await reject(/native attachment/);
  const take = join(site, 'take.bin'), saved = readFileSync(take);
  writeFileSync(take, 'different');
  save(config, { ...original, takeSha256: hash('different') });
  await reject(/live take/);
  save(config, original);
  await reject(/take.bin/);
  writeFileSync(take, saved);
  const player = join(site, 'play.mjs');
  writeFileSync(player, 'different');
  await reject(/play.mjs/);
  rmSync(player);
  symlinkSync(take, player);
  await reject(/regular file/);
});

// Eight broad bands survive H.264 quantization. From top to bottom they
// carry seven bits of frame index and one edition bit. Keep the default
// unmarked gray field for the existing attachment-only media test.
function calibration(width, height, code) {
  function chunk(name, data) {
    const part = Buffer.alloc(12 + data.length);
    part.writeUInt32BE(data.length);
    part.write(name, 4);
    data.copy(part, 8);
    part.writeUInt32BE(crc32(part.subarray(4, -4)), part.length - 4);
    return part;
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  head[9] = 2;
  const stride = 1 + width * 3, rgb = Buffer.alloc(height * stride, 120);
  for (let y = 0; y < height; y++) {
    rgb[y * stride] = 0;
    if (code !== undefined) {
      const bit = Math.floor(y * 8 / height);
      rgb.fill((code >> bit) & 1 ? 231 : 31, y * stride + 1, (y + 1) * stride);
    }
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head),
    chunk('IDAT', deflateSync(rgb)), chunk('IEND', Buffer.alloc(0))]);
}

function receipts(project, frames, indexed = false) {
  const shot = { name: 'Mira', width: 72, height: 128, frames: 120, fps: 24, seconds: 5, take: takeDigest(project) };
  mkdirSync(join(frames, '.frames'), { recursive: true });
  const recipe = join(frames, 'render.json');
  save(recipe, { version: 1, shot, capture: hash('test capture') });
  const render = hash(readFileSync(recipe)), gray = indexed ? undefined : calibration(72, 128);
  for (let i = 0; i < 120; i++) {
    const key = String(i).padStart(4, '0');
    const png = gray ?? calibration(72, 128, i);
    writeFileSync(join(frames, key + '.png'), png);
    save(join(frames, '.frames', key + '.json'), { render, files: { [key + '.png']: hash(png) } });
  }
}

test('verified studio alone, then both attachment orders without changing live bytes', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1', timeout: 180000,
}, async t => {
  const { root, site, project, frames, delivery, config, original, run, reject } = fixture(t);
  receipts(project, frames);
  const movie = await encodeCycles(project, frames, delivery, 72);
  for (const [file, change, message] of [
    [join(project, 'face.glb'), 'other', /face.glb/],
    [join(project, 'guides.npz'), 'other', /project/],
    [join(project, 'speech.json'), JSON.stringify({ ...read(join(project, 'speech.json')), samples: 239999 }), /alignment/],
    [join(frames, '.frames/0007.json'), '{}', /0007.png/],
    [join(frames, '0010.png'), 'bad', /0010.png/],
    [movie.output, 'other movie', /SHA-256|size/],
  ]) {
    const before = readFileSync(file);
    writeFileSync(file, change);
    await reject(message);
    writeFileSync(file, before);
  }
  // Mutate the site after the initial synchronous preflight while FFmpeg
  // verifies the two streams. Publication must preserve the concurrent edit.
  const before = readFileSync(config, 'utf8');
  const pending = run();
  writeFileSync(config, before + '\n');
  await assert.rejects(pending, /changed during verification/);
  assert.equal(readFileSync(config, 'utf8'), before + '\n');
  assert.ok(!existsSync(join(site, 'studio.mp4')));
  assert.ok(!readdirSync(site).some(name => name.startsWith('.studio-')));
  writeFileSync(config, before);
  const studio = await run();
  assert.deepEqual(studio, { src: 'studio.mp4', sha256: movie.verification.sha256, width: 72, height: 128 });
  assert.deepEqual(read(config), { ...original, studio });
  assert.deepEqual(readFileSync(join(site, studio.src)), readFileSync(movie.output));
  await assert.rejects(run(), /already attached/);
  const nativePng = calibration(432, 768);
  const film = openProject(project).film('Mira');
  const native = await renderProxy({ ...film, framePng: () => nativePng }, join(root, 'native'));
  await attach(site, native.output);
  const both = { ...original, studio, proxy: 'native.mp4', proxySha256: native.verification.sha256 };
  assert.deepEqual(read(config), both);
  const other = join(root, 'other');
  pack(project, other);
  await attach(other, native.output);
  const path = join(other, 'native.mp4');
  writeFileSync(path, 'changed');
  await assert.rejects(attachStudio(other, project, frames, delivery), /native.mp4/);
  writeFileSync(path, readFileSync(native.output));
  await attachStudio(other, project, frames, delivery);
  assert.deepEqual(read(join(other, 'config.json')), both);
  for (const root of [site, other]) {
    assert.equal(hash(readFileSync(join(root, 'take.bin'))), original.takeSha256);
    assert.equal(hash(readFileSync(join(root, both.proxy))), both.proxySha256);
    assert.equal(hash(readFileSync(join(root, studio.src))), studio.sha256);
  }
});

test('switch indexed studio and native movies in Chromium with a tiny live scene', {
  skip: process.env.RIFFGLASS_COMPARE_TEST !== '1', timeout: 600000,
}, async t => {
  const { root, site, project, frames, delivery, run } = fixture(t);
  receipts(project, frames, true);
  await encodeCycles(project, frames, delivery, 72);
  await run();
  const native = await renderProxy({ ...openProject(project).film('Mira'),
    framePng: i => calibration(432, 768, 128 | i) }, join(root, 'native'));
  await attach(site, native.output);
  globalThis.gc?.();
  const script = fileURLToPath(new URL('./compare-smoke.mjs', import.meta.url));
  execFileSync(process.execPath, [script, site, '--calibration'], { stdio: 'inherit', timeout: 480000 });
});
