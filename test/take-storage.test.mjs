import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync } from 'node:zlib';
import { capture, replay } from '../src/jobs.mjs';
import { core, hash, loadProject, maximumTake, validateTake } from '../src/project.mjs';
import { maximumAssetBytes, packStageTake } from '../src/stage-take.mjs';
import { packTakeStorage, unpackTakeStorage } from 'riffglass';
import { storeTakeFile } from '../src/take-storage.mjs';
import { initializeProject } from '../src/templates.mjs';
import { skyFromPixels, textureFromPixels } from '../src/texture-assets.mjs';

function stage() {
  const texture = textureFromPixels(16, 16, Buffer.alloc(1024, 50));
  const sky = skyFromPixels(4, 4, Buffer.from(Array.from({ length: 64 }, (_, i) => i * 7)));
  const view = { mode: 'perspective', eye: [2, 4, 6], target: [0, 0, 0], size: 50 };
  const pier = ['pier', 0, -0.25, 1, 0, 337.5, 1, null, { tilt: [1, 0, 0, 0] }];
  const skiff = ['skiff', 0, 3, 0, 0, 270, 1];
  const poses = [[pier, skiff], [skiff, pier], [skiff, ['pier', 0, 1 / 3, 1, 0, 0, 1]]];
  const sounds = ['mono', 'stereo'].map((id, channel) => {
    const samples = 8000;
    const data = Buffer.alloc(samples * 4);
    for (let i = 0; i < samples; i++) {
      // Exercise little-endian signed limits, modular wrap and a single
      // unequal pair at the end of an otherwise dual-mono track.
      const value = [0, 1, -1, 32767, -32768, -17][i % 6];
      data.writeInt16LE(value, i * 4);
      data.writeInt16LE(value + (channel && i === samples - 1 ? 33 : 0), i * 4 + 2);
    }
    return [id, { samples, pcm: data.toString('base64') }];
  });
  return {
    format: 'riffglass.stage-take/1', game: 'main.rg#Harbor', binding: { id: 'harbor', name: 'Harbor' }, version: 'a'.repeat(64),
    tickRate: 30, startTick: 0, endTick: 2, schemas: [], events: [],
    scene: { assets: [[{ kind: 'box', color: '#abcdee', center: [0, 0, 0], size: [2, 1, 4], texture: texture.id }]] },
    samples: poses.map(rows => [view, '#aec1df', rows]),
    textures: [texture, sky],
    audio: {
      format: 'riffglass.game-audio/2', sounds,
      cues: [{ tick: 1, gain: 0.3, pan: -0.2, id: 'stereo', fraction: 0.125 }],
    },
  };
}

const json = obj => Buffer.from(JSON.stringify(obj) + '\n');
const packed = () => packTakeStorage(json(stage()));
const signature = Buffer.from('RGTA/1\n');

function archive(header, payload) {
  const bytes = Buffer.from(JSON.stringify(header));
  const length = Buffer.alloc(4);
  length.writeUInt32LE(bytes.length);
  return Buffer.concat([signature, length, bytes, payload]);
}

function edit(bytes, change) {
  const at = signature.length + 4;
  const end = at + bytes.readUInt32LE(signature.length);
  const header = JSON.parse(bytes.subarray(at, end));
  const payload = Buffer.from(bytes.subarray(end));
  const result = change(header, payload);
  return archive(header, Buffer.isBuffer(result) ? result : payload);
}

function forged(take) {
  const raw = json(take);
  const payload = brotliCompressSync(raw);
  const source = { format: take.format, bytes: raw.length, digest: hash(raw) };
  return archive({ source, body: { codec: 'json', bytes: raw.length, digest: source.digest, stored: payload.length }, media: [] }, payload);
}

test('RGTA stores exact stage /1–/3 bytes, changed slots, PCM, textures and timed cues', () => {
  const take = stage();
  const indexed = packStageTake(take, { indexed: true });
  assert.deepEqual(indexed.samples[1][2], [1, 0]);
  assert.equal(indexed.samples[2][2][0], null);
  for (const value of [take, packStageTake(take), indexed]) {
    const bytes = json(value);
    const archive = packTakeStorage(bytes);
    assert.ok(archive.length < bytes.length / 10);
    assert.ok(archive.equals(packTakeStorage(new Uint8Array(bytes))));
    edit(archive, header => assert.deepEqual(header.media.map(b => b.codec), ['pcm1', 'pcm2', 'rgba', 'rgbe']));
    const output = unpackTakeStorage(archive);
    assert.ok(output.equals(bytes));
    const restored = validateTake(JSON.parse(output), 'restored.take', undefined, { hydrate: true });
    assert.deepEqual(restored.samples, take.samples);
    assert.equal(restored.audio.cues[0].fraction, 0.125);
    for (const [id, sound] of take.audio.sounds) {
      const input = Buffer.from(sound.pcm, 'base64');
      const { audio } = restored.audio.sounds.get(id);
      for (let i = 0; i < sound.samples; i++) for (let channel = 0; channel < 2; channel++) {
        assert.equal(audio(i, channel) * 32768, input.readInt16LE(i * 4 + channel * 2));
      }
    }
  }
});

test('bare stage takes also round-trip without a trailing newline', () => {
  const { audio, textures, ...take } = stage();
  delete take.scene.assets[0][0].texture;
  const bytes = Buffer.from(JSON.stringify(take));
  assert.deepEqual(unpackTakeStorage(packTakeStorage(bytes)), bytes);
});

test('packer rejects malformed sources and any spelling it could not restore exactly', () => {
  const invalid = input => assert.throws(() => packTakeStorage(input), { code: 'RG305' });
  invalid(Buffer.from('{"format":"riffglass.stage-take/4"}'));
  invalid(Buffer.from('{"format":"riffglass.grid-take/1"}'));
  invalid(Buffer.from('{"a":0,"a":1}'));
  invalid(Buffer.from([123, 34, 255, 34, 58, 49, 125]));
  invalid(Buffer.from(JSON.stringify(stage(), null, 2)));
  invalid(Buffer.concat([json(stage()), Buffer.from('\n')]));
  const bad = stage();
  bad.audio.sounds[0][1].samples = 1;
  invalid(json(bad));
  const broken = stage();
  broken.textures[0].id = 'e'.repeat(64);
  invalid(json(broken));
});

test('header, stream lengths, digests and field bindings are checked individually', () => {
  const data = packed();
  const reject = (bytes, message) => assert.throws(() => unpackTakeStorage(bytes), { code: 'RG305', message });
  reject(Buffer.from('RGTA/2\n0000'), /RGTA\/1/);
  reject(data.subarray(0, data.length - 1), /size/);
  reject(Buffer.concat([data, Buffer.of(1)]), /lengths/);
  reject(edit(data, h => h.source.format = 'riffglass.stage-take/4'), /version/);
  reject(edit(data, h => h.source.digest = 'b'.repeat(64)), /Restored take digest/);
  reject(edit(data, h => h.body.digest = 'c'.repeat(64)), /block digest/);
  reject(edit(data, h => h.media[0].digest = 'd'.repeat(64)), /block digest/);
  reject(edit(data, h => h.media[0].codec = 'pcm3'), /codec/);
  reject(edit(data, h => h.media.reverse()), /does not match/);
  reject(edit(data, h => h.media[0].unknown = true), /size or digest/);
  reject(edit(data, h => { h.body.bytes--; h.source.bytes--; }), /decompress/);
  reject(edit(data, h => h.media[1].codec = 'pcm1'), /decompress/);
  reject(edit(data, h => h.media[0].codec = 'pcm2'), /block length/);
  reject(edit(data, (h, raw) => {
    h.media.at(-1).stored++;
    return Buffer.concat([raw, Buffer.of(0)]);
  }), /block length/);
  reject(edit(data, (h, raw) => { raw[h.body.stored + 1] ^= 255; }), /decompress|block (length|digest)/);
});

test('media budgets reject impossible allocations before opening even the JSON stream', () => {
  const invalid = (method, message) => assert.throws(() => unpackTakeStorage(edit(packed(), (header, payload) => {
    method(header);
    payload.fill(0);
  })), { code: 'RG305', message });
  invalid(h => h.source.bytes = maximumTake + 1, /source take/);
  invalid(h => h.media[0].bytes = 3, /alignment/);
  invalid(h => h.media[0].bytes = 16 * 48000 * 4 + 4, /PCM budget/);
  invalid(h => h.media = Array(6).fill({ ...h.media[0], stored: 1, bytes: 16 * 48000 * 4 }), /PCM budget/);
  invalid(h => h.media = Array(3).fill({ ...h.media[2], stored: 1, bytes: 4 * 1024 * 1024 }), /texture budget/);
  invalid(h => h.media = Array(65).fill({ ...h.media[0], stored: 1 }), /PCM budget/);
  invalid(h => h.media[0].stored = -1, /size/);
});

test('a matching digest does not excuse invalid frames, oversized meshes or unbound media', () => {
  const { audio, textures, ...take } = stage();
  delete take.scene.assets[0][0].texture;
  const reject = (value, message) => assert.throws(() => unpackTakeStorage(forged(value)), { code: 'RG305', message });
  reject({ ...take, endTick: 2049 }, /track/);
  reject({ ...take, audio }, /count/);
  reject({ ...take, textures }, /count/);
  reject({ ...take, scene: { assets: [Array(8193).fill(null)] } }, /part budget/);
  reject({ ...take, scene: { assets: Array(257).fill([]) } }, /stage assets/);
  reject({ ...take, endTick: 332, samples: Array(333).fill([{}, '', Array(256).fill(0)]) }, /poses/);
  reject({ ...take, format: 'riffglass.stage-take/3', scene: { bytes: maximumAssetBytes + 1 } }, /stage asset size/);
  const compact = packStageTake(take, { indexed: true });
  compact.samples[1][2][0] = 99;
  reject(compact, /missing previous/);
  take.samples[0][2][0][6] = -1;
  reject(take, /transform/);
});

test('a restored recording keeps its capture identity and plays in an authored film', t => {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-archive-film-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  initializeProject(dir, 'stage');
  writeFileSync(join(dir, 'main.rg'), `
const hull = box(1m, 1m, 2m)
record State(n: Int)
system advance(s: State, i: WorldInput) -> State { return State(s.n + 1) }
fn draw(s: State) -> Scene3D {
    let boat = object3d("boat", hull, point3(s.n * 0.1m, 0m, 0m))
    let view = perspective(point3(0m, 1m, 5m), point3(0m, 0m, 0m))
    return scene3d([boat], view)
}
game Voyage { initial = State(0) step = advance draw = draw tickRate = 30 }
export Voyage to "voyage.html"
input shot = takeFile("takes/restored.take")
video Evening { sequence [shot.window(0s, 1s).interpolated()] }
export Evening to "evening.mp4" at 24fps
`);
  writeFileSync(join(dir, 'input.json'), json({ commands: [{ ticks: 30, keys: [] }] }));
  const record = compact => capture(loadProject(dir), 'Voyage', 'takes/raw.take', undefined, 'input.json', { compact });
  const regular = record(false);
  const indexed = record(true);
  const replayBytes = recording => readFileSync(join(dir, recording.replay));
  assert.deepEqual(replayBytes(regular), replayBytes(indexed));
  for (const recording of [regular, indexed]) {
    const original = readFileSync(join(dir, recording.object));
    const restored = unpackTakeStorage(packTakeStorage(original));
    assert.equal(hash(restored), recording.content);
    writeFileSync(join(dir, 'takes/restored.take'), restored);
    const project = loadProject(dir);
    assert.equal(replay(project, 'Voyage', recording.replay).ticks, 30);
    const timeline = core.timeline(project.plan(project.target('Evening')).value);
    const frame = timeline.sample(core.decimal(0.25), false);
    assert.ok(Math.abs(frame.objects[0].position[0] - 0.75) < 1e-9);
  }
});

test('CLI file handling rejects traversal, object stores and existing outputs', t => {
  // Match the CLI's canonical project root even when macOS aliases the temporary directory.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'riffglass-storage-files-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'source.take'), json(stage()));
  const store = (input, output, pack = true) => storeTakeFile(dir, input, output, pack);
  assert.throws(() => store('source.take'), { code: 'RG000' });
  for (const path of ['../stolen.rgta', 'takes/objects/stale.rgta', 'packages/objects/stale.rgta', 'bad.take']) {
    assert.throws(() => store('source.take', path), { code: 'RG401' });
  }
  assert.throws(() => store('../source.take', 'out.rgta'), { code: 'RG401' });
  store('source.take', 'backup/saved.rgta');
  assert.throws(() => store('backup/saved.rgta', 'source.take', false), { code: 'RG401', message: /already exists/ });
  assert.deepEqual(readFileSync(join(dir, 'source.take')), json(stage()));
});

test('pack-take and unpack-take work without a project manifest and report verified identities', t => {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-take-storage-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
  const call = (...args) => spawnSync(process.execPath, [cli, '--project', dir, '--json', ...args], { encoding: 'utf8' });
  const bytes = json(stage());
  writeFileSync(join(dir, 'source.take'), bytes);
  const pack = call('pack-take', 'source.take', '--out', 'out.rgta');
  assert.equal(pack.status, 0, pack.stderr);
  const archive = readFileSync(join(dir, 'out.rgta'));
  assert.deepEqual(JSON.parse(pack.stdout), {
    input: 'source.take', output: 'out.rgta', inputBytes: bytes.length, bytes: archive.length,
    inputSha256: hash(bytes), sha256: hash(archive),
  });
  const unpack = call('unpack-take', 'out.rgta', '--out', 'takes/restored.take');
  assert.equal(unpack.status, 0, unpack.stderr);
  assert.equal(JSON.parse(unpack.stdout).sha256, hash(bytes));
  assert.deepEqual(readFileSync(join(dir, 'takes/restored.take')), bytes);
  writeFileSync(join(dir, 'corrupt.rgta'), archive.subarray(0, archive.length - 1));
  const corrupt = call('unpack-take', 'corrupt.rgta', '--out', 'invalid.take');
  assert.equal(corrupt.status, 1);
  assert.equal(JSON.parse(corrupt.stderr).code, 'RG305');
  assert.equal(existsSync(join(dir, 'invalid.take')), false);
  const badOption = call('pack-take', 'source.take', '--compact', '--out', 'alt.rgta');
  assert.equal(badOption.status, 2);
  assert.equal(JSON.parse(badOption.stderr).code, 'RG000');
  assert.equal(existsSync(join(dir, 'alt.rgta')), false);
});
