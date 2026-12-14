import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { openProject, verifyFilm } from 'riffglass';
import { initializeProject } from '../src/templates.mjs';
import { hash } from '../src/project.mjs';

const media = { skip: process.env.RIFFGLASS_MEDIA_TEST !== '1', timeout: 90000 };
const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));

function mock(t, rate = '12fps') {
  const root = mkdtempSync(join(tmpdir(), 'riffglass delivery '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'motion');
  writeFileSync(join(root, 'main.rg'), `sound Bell = tone(540, 0.45s)
video Film {
    sequence [
        card("Golden hour", "I", 0.5s).shot("opening"),
        card("Dusk", "II", 0.5s).score(Bell, pan = -0.5).shot("close")
    ]
}
export Film to "film/pair.mp4" at ${rate}
`);
  const film = openProject(root).film('Film');
  return { root, film, settings: { size: '160x90', stems: true } };
}

test('all native film cache keys bind the ordered pictures, including on resumed delivery', t => {
  const { root, film, settings } = mock(t, '4fps');
  const run = () => film.deliver({ ...settings, pngOnly: true });
  const first = run();
  const path = join(root, first.sequence, 'frame-000001.png');
  const bytes = readFileSync(path);
  const hashes = Array.from({ length: 4 }, (_, i) => hash(readFileSync(join(root, first.sequence, `frame-00000${i}.png`))));
  assert.equal(first.frameDigest, hash(hashes.join('')));
  assert.ok(run().reusedDelivery);
  const other = readFileSync(join(root, first.sequence, 'frame-000002.png'));
  assert.notDeepEqual(other, bytes);
  writeFileSync(path, other);
  writeFileSync(path + '.sha256', hash(other));
  const changed = run();
  assert.equal(changed.reusedFrames, 4);
  assert.equal(changed.reusedDelivery, false);
  assert.notEqual(changed.frameDigest, first.frameDigest);
  assert.notEqual(changed.cacheKey, first.cacheKey);
  assert.match(changed.frameDigest, /^[a-f0-9]{64}$/);
});

test('film verification refuses path traversal, non-video artifacts and a cancelled request before starting any decoder', async t => {
  const { root, film, settings } = mock(t, '2fps');
  const { manifest } = film.deliver({ ...settings, pngOnly: true });
  await assert.rejects(verifyFilm(root, 'build/../escape.video.manifest.json'), { code: 'RG401' });
  await assert.rejects(verifyFilm(root, manifest), { code: 'RG445', message: /H.264/ });
  await assert.rejects(verifyFilm(root, manifest, { compare: 1 }), { code: 'RG445' });
  await assert.rejects(verifyFilm(root, manifest, { signal: AbortSignal.abort() }), { name: 'AbortError' });
});

test('verify-film checks a decoded master and a named shot, reports quality in absolute frames, and needs no source', media, async t => {
  const { root, film, settings } = mock(t);
  const all = film.deliver({ ...settings, loudness: -19 });
  const excerpt = film.deliver({ ...settings, shot: 'close', loudness: -19 });
  writeFileSync(join(root, 'main.rg'), 'removed from the archive');
  const report = await verifyFilm(root, all.manifest, { compare: true });
  assert.equal(report.sha256, hash(readFileSync(join(root, all.output))));
  assert.equal(report.video.frames, 12);
  assert.deepEqual(report.video.range, [0, 12]);
  assert.equal(report.video.color, 'bt709');
  assert.equal(report.audio.samples, 48000);
  assert.equal(report.audio.comparedSamples, 48000);
  assert.ok(report.audio.snrDb > 15);
  assert.ok(Math.abs(report.audio.decoded.loudnessLufs + 19) < 0.5);
  assert.ok(report.audio.decoded.truePeak[0] > report.audio.decoded.truePeak[1]);
  assert.equal(report.comparison.frameDigest, all.frameDigest);
  assert.equal(report.comparison.digestInManifest, true);
  assert.ok(report.comparison.minSSIM > 0.9);
  assert.ok(report.comparison.psnrDb > 30);
  assert.deepEqual(report.warnings, []);
  const run = (...options) => spawnSync(process.execPath, [cli, 'verify-film', excerpt.manifest, '--project', root, ...options], { encoding: 'utf8' });
  const json = run('--compare', '--json');
  assert.equal(json.status, 0, json.stderr);
  const shot = JSON.parse(json.stdout);
  assert.deepEqual(shot.video.range, [6, 12]);
  assert.equal(shot.audio.samples, 24000);
  assert.ok(shot.comparison.worstSSIM >= 6 && shot.comparison.worstSSIM < 12);
  assert.equal(shot.comparison.frameDigest, excerpt.frameDigest);
  rmSync(join(root, excerpt.sequence), { recursive: true });
  const archived = run();
  assert.equal(archived.status, 0, archived.stderr);
  assert.match(archived.stdout, /6 frames at 12 fps/);
  assert.match(archived.stdout, /dBTP/);
  await assert.rejects(verifyFilm(root, excerpt.manifest, { compare: true }), { code: 'RG402' });
});

test('fractional-rate and custom transparent frames carry their rate, conversion and digest through decoding', media, async t => {
  const { root, film, settings } = mock(t, 'rate(30000, 1001)');
  const result = await film.deliverWith({ ...settings, key: 'gradient1', frame({ index, width, height }) {
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i += 4) data.set([216, 80, index * 7, Math.round((i / 4 % width) / width * 255)], i);
    return { width, height, pixels: data };
  } });
  assert.equal(result.video.premultiply, true);
  const report = await verifyFilm(root, result.manifest, { compare: true });
  assert.equal(report.video.rate, '30000/1001');
  assert.equal(report.video.frames, 30);
  assert.equal(report.audio.samples, 48000);
  assert.equal(report.comparison.frameDigest, result.frameDigest);
  assert.ok(report.comparison.meanSSIM > 0.95);
  const path = join(root, result.sequence, 'frame-000001.png');
  writeFileSync(path, readFileSync(join(root, result.sequence, 'frame-000002.png')));
  await assert.rejects(verifyFilm(root, result.manifest, { compare: true }), { code: 'RG445', message: /PNG for frame 1/ });
  writeFileSync(path + '.sha256', hash(readFileSync(path)));
  await assert.rejects(verifyFilm(root, result.manifest, { compare: true }), { code: 'RG445', message: /Ordered PNG digest/ });
});

test('manifest mismatches, damaged audio, a truncated MP4 and unexpected dimensions fail verification', media, async t => {
  const { root, film, settings } = mock(t);
  const delivery = film.deliver(settings);
  const check = () => verifyFilm(root, delivery.manifest);
  const file = join(root, delivery.manifest);
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const save = value => writeFileSync(file, JSON.stringify(value));
  save({ ...manifest, profile: { ...manifest.profile, width: 320 } });
  await assert.rejects(check(), { code: 'RG445', message: /dimensions/ });
  save({ ...manifest, outputs: { ...manifest.outputs, '../master.wav': {} } });
  await assert.rejects(check(), { code: 'RG401' });
  save(manifest);
  const audio = join(root, delivery.audio);
  const original = readFileSync(audio);
  writeFileSync(audio, 'missing');
  await assert.rejects(check(), { code: 'RG445', message: /SHA-256 mismatch/ });
  writeFileSync(audio, original);
  const mp4 = join(root, delivery.output);
  const piece = readFileSync(mp4).subarray(0, 614);
  manifest.outputs[delivery.output.slice(6)] = { size: piece.length, sha256: hash(piece) };
  save(manifest);
  writeFileSync(mp4, piece);
  await assert.rejects(check(), { code: 'RG445' });
});

test('the JavaScript host can request a browser movie, compare it and reuse the verified picture sequence', {
  skip: media.skip || !process.env.RIFFGLASS_CHROME, timeout: 90000,
}, async t => {
  const { root } = mock(t);
  writeFileSync(join(root, 'main.rg'), `
const origin = point3(0m, 0m, 0m)
const block = object3d("block", box(1m, 0.7m, 1m).paint("#ffaa63"), origin).tumbling(18deg, 35deg)
const scene = scene3d([block], perspective(point3(0m, 1m, 3m), origin, 42deg))
    .lit(point3(2m, 3m, 4m))
video Test { sequence [sceneShot(scene, 0.5s)] }
export Test to "sample.mp4" at 12fps
`);
  const film = openProject(root).film('Test');
  await assert.rejects(film.deliverBrowser({ renderer: 'unknown' }), { code: 'RG405' });
  assert.throws(() => film.deliver({ loudness: 21 }), { code: 'RG405' });
  assert.throws(() => film.deliver({ audioOnly: true, pngOnly: true }), { code: 'RG405' });
  const deliver = () => film.deliverBrowser({ size: '160x90', temporal: 2, shutter: 90, chrome: process.env.RIFFGLASS_CHROME });
  const first = await deliver();
  assert.equal(first.browserStarted, true);
  assert.equal(first.video.premultiply, false);
  const check = await verifyFilm(root, first.manifest, { compare: true });
  assert.equal(check.comparison.frameDigest, first.frameDigest);
  assert.equal(check.audio.decoded.loudnessLufs, null);
  const again = await deliver();
  assert.equal(again.browserStarted, false);
  assert.equal(again.reusedDelivery, true);
  assert.equal(again.frameDigest, first.frameDigest);
});
