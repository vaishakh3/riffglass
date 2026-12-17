import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { openProject, version } from '../../../src/api.mjs';
import { png } from '../../../src/artifacts.mjs';
import { soundWav } from './movie.mjs';
import { pack } from './pack.mjs';
import { attach } from './proxy.mjs';
import { renderProxy } from './render-proxy.mjs';
import { deserialize } from './stream.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const save = (file, data) => writeFileSync(file, JSON.stringify(data));
const line = 'Here is a tiny test <take>.';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'presenter web '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, 'source'), site = join(root, 'site'), delivery = join(root, 'delivery');
  mkdirSync(project);
  save(join(project, 'riffglass.json'), { format: 1, entry: 'main.rg' });
  save(join(project, 'riffglass.lock.json'), { format: 1, toolchain: version, dependencies: [] });
  save(join(project, 'speech.json'), { line, voice: 'supplied' });
  const source = join(project, 'main.rg');
  writeFileSync(source, `
const origin = point3(0m, 0m, 0m)
const rig = skeleton([joint("base", origin)])
const turn = jointMotion(5s, [jointKey(0s, "base"), jointKey(5s, "base", roll = 12deg)])
const block = box(0.4m, 0.5m, 0.2m).skinned(rig).withClip("turn", turn)
const actor = object3d("stand", block, origin).playing("turn")
const front = perspective(point3(0m, 0m, 4m), origin, 28deg)
const shot = scene3d([actor], front, "#383838").lit(point3(0m, 4m, 3m))
sound Note = tone(420, 0.8s)
video Mira { sequence [sceneShot(shot, 5s).score(Note)] }
export Mira to "mira.mp4" at 24fps
`);
  const film = () => openProject(project).film('Mira');
  const edit = () => writeFileSync(source, readFileSync(source, 'utf8').replace('12deg', '35deg'));
  return { root, project, site, delivery, film, edit, metadata: join(project, 'performance.json'),
    config: join(site, 'config.json'), file: join(delivery, 'build/native.mp4') };
}

test('the phone take carries evaluated camera positions through the last scene frame', t => {
  const { project, site, metadata } = fixture(t);
  save(metadata, { performer: 'ines', handheld: { seed: 1489, views: 2 } });
  const script = join(project, 'main.rg');
  const keys = '[viewKey(0ms, front, "linear"), viewKey(5s, perspective(point3(0.03m, 0m, 4m), origin, 28deg), "linear")]';
  writeFileSync(script, readFileSync(script, 'utf8').replace('.score(Note)', '.withViews(' + keys + ', "curved").score(Note)'));
  pack(project, site);
  const take = deserialize(Uint8Array.from(gunzipSync(readFileSync(join(site, 'take.bin')))).buffer);
  assert.equal(take.format, 'mira.web/2');
  assert.equal(take.views.length, 120);
  for (const i of [0, 46, 119]) assert.ok(Math.abs(take.views[i].eye[0] - .03 * i / 120) < 1e-9);
});

test('pack keeps live bytes and the renderer fingerprint while labelling both performers and legacy projects', t => {
  const { project, site, film, edit, metadata } = fixture(t);
  const source = film();
  const fingerprint = source.estimate({ size: '432x768', spatial: 2 }).fingerprint;
  const audio = soundWav(source);
  let baseline;
  for (const [key, name] of [['legacy', 'Mira'], ['mira', 'Mira'], ['ines', 'Inés']]) {
    if (key !== 'legacy') save(metadata, { performer: key });
    const output = site + key;
    assert.equal(pack(project, output).displayName, name);
    const config = read(join(output, 'config.json'));
    const bytes = readFileSync(join(output, 'take.bin'));
    assert.equal(config.fingerprint, fingerprint);
    assert.deepEqual([config.width, config.height, config.count, config.fps], [432, 768, 120, 24]);
    assert.equal(config.takeSha256, hash(bytes));
    assert.equal(config.wavSha256, hash(audio));
    assert.equal(config.displayName, name);
    assert.equal(config.portraitId, undefined);
    assert.equal(config.voiceLabel, 'Supplied narration');
    assert.equal(config.line, line);
    const html = readFileSync(join(output, 'index.html'), 'utf8');
    assert.ok(html.includes('<title>' + name + ' • Riffglass</title>'));
    assert.ok(html.includes('<h1 id="name">' + name + '</h1>'));
    assert.ok(html.includes('aria-label="' + name + ' speaking to camera"'));
    assert.ok(html.includes('aria-label="' + name + ' speaking to camera, rendered video"'));
    assert.ok(html.includes('Supplied narration') && !html.includes(line) && !html.includes('{{'));
    if (baseline) assert.deepEqual(bytes, baseline);
    else {
      baseline = bytes;
      const data = deserialize(Uint8Array.from(gunzipSync(bytes)).buffer);
      assert.equal(data.frames.length, 120);
      assert.equal(data.fps, 24);
      assert.deepEqual(Buffer.from(data.voice.buffer, data.voice.byteOffset, data.voice.byteLength), audio.subarray(44));
    }
  }
  const identity = { format: 'riffglass.portrait/v1', id: 'mara' };
  save(metadata, { performer: 'mira', identity });
  assert.equal(pack(project, site + '-baked').displayName, 'Mara');
  assert.equal(read(join(site + '-baked', 'config.json')).portraitId, 'mara');
  const html = readFileSync(join(site + '-baked', 'index.html'), 'utf8');
  assert.ok(html.includes('<title>Mara • Riffglass</title>'));
  for (const invalid of [null, [], { ...identity, id: '<a>' }, { ...identity, format: 'v2' }]) {
    save(metadata, { performer: 'mira', identity: invalid });
    assert.throws(() => pack(project, site), /Invalid portrait label/);
    assert.ok(!existsSync(site));
  }
  save(metadata, { performer: '<img>' });
  assert.throws(() => pack(project, site), /Unknown presenter/);
  assert.ok(!existsSync(site));
  save(metadata, {});
  save(join(project, 'speech.json'), { line, voice: 'slt' });
  edit();
  pack(project, site);
  const changed = read(join(site, 'config.json'));
  assert.equal(changed.displayName, 'Mira');
  assert.equal(changed.voiceLabel, 'Synthetic voice');
  assert.notEqual(changed.fingerprint, fingerprint);
  assert.equal(changed.wavSha256, hash(audio));
  assert.throws(() => pack(project, site), /new directory/);
});


test('attachment rejects a different take, malformed profiles and tampered files without modifying the site', async t => {
  const { project, site, film, edit, config, file, delivery } = fixture(t);
  const before = film().estimate({ size: '432x768', spatial: 2 }).fingerprint;
  edit();
  pack(project, site);
  const packaged = read(config);
  const live = join(site, 'take.bin');
  const original = readFileSync(live);
  const manifest = join(delivery, 'build/native.video.manifest.json');
  const packets = Array.from({ length: 120 }, (_, frame) => ({ frame, sha256: hash(String(frame)) }));
  const renderer = { sdk: version, backend: 'software', spatial: 2, temporal: 1, fingerprint: packaged.fingerprint };
  const profile = {
    kind: 'presenter-stream', target: 'Mira', renderer, frames: 120, rate: '24', width: 432, height: 768,
    range: [0, 120], video: { codec: 'h264' }, mix: { sampleRange: [0, 240000], videoAudioCodec: 'aac-lc' },
    packets, frameDigest: hash(packets.map(p => p.sha256).join('')),
  };
  const outputs = {
    'native.mp4': { size: 4, sha256: hash('good') },
    'native.wav': { size: 960044, sha256: packaged.wavSha256 },
  };
  const archive = { target: 'Mira', toolchain: version, format: 'riffglass.artifacts/1', profile, outputs };
  const reject = async message => {
    const snapshot = readFileSync(config, 'utf8');
    await assert.rejects(attach(site, file), message);
    assert.equal(readFileSync(config, 'utf8'), snapshot);
    assert.ok(!existsSync(join(site, 'native.mp4')));
  };
  await assert.rejects(attach(site, join(site, 'mira.mp4')), /build\/native.mp4/);
  mkdirSync(join(delivery, 'build'), { recursive: true });
  writeFileSync(file, 'oops');
  await reject(/manifest/);
  save(config, { count: 120, fps: 24, line });
  await reject(/Repack/);
  save(config, { ...packaged, width: 540, height: 960 });
  await reject(/Repack/);
  save(config, packaged);
  writeFileSync(live, 'changed');
  await reject(/live performance/);
  writeFileSync(live, original);
  save(manifest, { ...archive, profile: { ...profile, renderer: { ...renderer, fingerprint: before } } });
  await reject(/fingerprint/);
  for (const patch of [
    { renderer: { ...renderer, backend: 'cycles' } }, { renderer: { ...renderer, spatial: 1 } },
    { width: 540, height: 960 }, { rate: '23' }, { frames: 119 }, { range: [1, 120] },
    { mix: { ...profile.mix, sampleRange: [1, 240001] } },
  ]) {
    save(manifest, { ...archive, profile: { ...profile, ...patch } });
    await reject(/profile/);
  }
  save(manifest, { ...archive, outputs: { ...outputs, 'native.wav': { sha256: hash('different mix') } } });
  await reject(/soundtrack/);
  save(manifest, archive);
  await reject(/SHA-256/);
});

const media = { skip: process.env.RIFFGLASS_MEDIA_TEST !== '1', timeout: 90000 };
test('a verified native delivery attaches byte-for-byte once', media, async t => {
  const { project, site, delivery, config, file, film, edit } = fixture(t);
  pack(project, site);
  const packed = read(config);
  // Only one solid colour packet is needed. Reuse it to exercise every
  // timestamp and the production encoder and verifier with no portrait draw.
  const image = png({ width: 432, height: 768, pixels: new Uint8Array(432 * 768 * 4).fill(255) });
  const source = { ...film(), framePng: () => image };
  const movie = await renderProxy(source, delivery);
  assert.equal(movie.output, file);
  edit();
  const other = site + '-different-turn';
  pack(project, other);
  await assert.rejects(attach(other, file), /fingerprint/);
  assert.ok(!existsSync(join(other, 'native.mp4')));
  const result = await attach(site, file);
  const attached = read(config);
  assert.deepEqual(attached, { ...packed, proxy: 'native.mp4', proxySha256: result.proxySha256 });
  const bytes = readFileSync(join(site, attached.proxy));
  assert.deepEqual(bytes, readFileSync(file));
  assert.equal(hash(bytes), movie.verification.sha256);
  await assert.rejects(attach(site, file), /already attached/);
  assert.deepEqual(readFileSync(join(site, attached.proxy)), bytes);
});
