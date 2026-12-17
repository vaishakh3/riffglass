import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { version } from '../../../src/api.mjs';
import { takeDigest } from '../cycles/take.mjs';
import { exportTake, options, verifyExport } from './export.mjs';
import { pack } from './pack.mjs';
import { share } from './pair/share.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(readFileSync(file));
const save = (file, value) => writeFileSync(file, JSON.stringify(value));

function fixture(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'webgl export '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, 'take'), site = join(root, 'page'), out = join(root, 'result');
  mkdirSync(project);
  save(join(project, 'riffglass.json'), { format: 1, entry: 'main.rg' });
  save(join(project, 'riffglass.lock.json'), { format: 1, toolchain: version, dependencies: [] });
  save(join(project, 'speech.json'), { line: 'One sound.' });
  writeFileSync(join(project, 'main.rg'), `
const base = point3(0m, 0m, 0m)
const rig = skeleton([joint("base", base)])
const move = jointMotion(5s, [jointKey(0s, "base"), jointKey(5s, "base", roll = 12deg)])
const cube = box(0.4m, 0.5m, 0.2m).skinned(rig).withClip("move", move)
const model = object3d("stand", cube, base).playing("move")
const lens = perspective(point3(0m, 0m, 4m), base, 28deg)
const scene = scene3d([model], lens, "#383838").lit(point3(0m, 4m, 3m))
sound Note = tone(420, 4s)
video Mira { sequence [sceneShot(scene, 5s).score(Note)] }
export Mira to "mira.mp4" at 24fps
`);
  // Exercise the optional external project seal with tiny independent files.
  const models = {};
  for (const key of ['brows', 'eyes', 'face', 'hair', 'oral', 'outfit']) {
    writeFileSync(join(project, key + '.glb'), key);
    models[key] = { bytes: key.length, sha256: hash(key) };
  }
  save(join(project, 'performance.json'), { performer: 'ines', models });
  writeFileSync(join(project, 'guides.npz'), 'fixture');
  pack(project, site);
  return { site, out, project, root, receipt: join(out, 'webgl.json'), config: join(site, 'config.json') };
}

// Only the page-side GPU readback is synthetic. Exercise the real offline
// transfer, vertical flip, PNG encoding, receipt binding and movie writer.
function browser({ drift = false, wrongSize = false } = {}) {
  const requested = [];
  let pixels, width, height;
  const page = {
    goto() {},
    evaluate(fn, arg) {
      if (arg === undefined || !pixels && typeof arg === 'number') return;
      if (Array.isArray(arg)) {
        const [offset, size] = arg;
        if (typeof size === 'string') return;
        return pixels.toString('base64', offset, offset + size);
      }
      if (typeof arg === 'object') {
        ({ width, height } = arg);
        pixels = Buffer.alloc(width * height * 4, 255);
        return { ...arg, width: width + Number(wrongSize), samples: arg.antialias ? 8 : 0,
          adapter: 'test device', alpha: false, colorSpace: 'srgb' };
      }
      const blue = drift && requested.includes(arg) ? 90 : 17;
      requested.push(arg);
      pixels.fill(Buffer.from([52, 63, blue, 255]));
      pixels.fill(Buffer.from([223, 130, blue, 255]), width * arg * 4, width * (arg + 11) * 4);
      return { calls: 1, triangles: 12, visibleInstances: 1, jointBytes: 48, ms: 0 };
    },
  };
  return { requested, version: () => 'test build', newContext: () => ({
    route() {}, newPage: () => page, close: async () => {},
  }) };
}

test('the CLI distinguishes PNG lists, full movies and browser-free verification', () => {
  const opts = (...args) => options(['source', 'result', ...args]).opts;
  assert.equal(opts().frames, undefined);
  assert.deepEqual(opts('--frames', 'all').frames, Array.from({ length: 120 }, (_, i) => i));
  assert.deepEqual(opts('--frames', '21,4,0', '--probe', '4,21,4').probe, [4, 21, 4]);
  assert.equal(opts('--verify', '--no-aa').antialias, false);
  for (const bad of ['120', '-1', '23,', '1,1', 'NaN', '0x10', '', '1.5']) assert.throws(() => opts('--frames', bad));
  for (const bad of ['88', '800', '1098']) assert.throws(() => opts('--width', bad));
  assert.throws(() => opts('--frames', '20', '--posters', '12'));
  assert.throws(() => opts('--frames', '20', '--probe', '12'));
  assert.throws(() => opts('--verify', '--swiftshader'));
});

test('arbitrary frame order keeps timed captions, opaque pixels and source digests', async t => {
  const { site, out, receipt, config } = fixture(t);
  save(config, { ...read(config), captions: [
    { start: 125, end: 875, text: 'One' }, { start: 875, end: 1000, text: 'sound.' },
  ] });
  const gpu = browser();
  const opts = { width: 90, frames: [21, 5, 119, 0], probe: [0, 119, 5, 21, 5] };
  const result = await exportTake(gpu, site, out, opts);
  assert.deepEqual(gpu.requested, [...opts.frames, ...opts.probe]);
  assert.equal(result.renderer.samples, 8);
  assert.equal(result.renderer.backend, 'webgl2');
  assert.equal(result.renderer.source.takeSha256, hash(readFileSync(join(site, 'take.bin'))));
  const { pictures } = read(receipt);
  assert.deepEqual(pictures.map(p => p.sample), [42000, 10000, 238000, 0]);
  assert.deepEqual(pictures.map(p => p.caption), ['sound.', 'One', '', '']);
  assert.equal(new Set(pictures.map(p => p.rgbaSha256)).size, 4);
  assert.deepEqual(await verifyExport(out, site, { frames: opts.frames }), result);
  await assert.rejects(verifyExport(out, site, { width: 180 }), /buffer/);
  await assert.rejects(verifyExport(out, site, { frames: [21] }), /selection/);
  await assert.rejects(exportTake(gpu, site, out, opts), /new output/);
  const extra = join(out, '0111.png');
  writeFileSync(extra, 'unexpected');
  await assert.rejects(verifyExport(out, site), /set of PNG/);
  rmSync(extra);
  writeFileSync(join(out, '0005.png'), readFileSync(join(out, '0021.png')));
  await assert.rejects(verifyExport(out, site), /Changed WebGL2 picture/);
  save(config, { ...read(config), fingerprint: '0'.repeat(64) });
  await assert.rejects(verifyExport(out, site), /Changed WebGL2 source/);
});

test('paired exports bind both physical inputs and the raw stream across gzip versions', async t => {
  const { site, out, project, config, root, receipt } = fixture(t);
  save(join(project, 'speech.json'), { line: 'Other sound.' });
  const second = join(root, 'second');
  pack(project, second);
  const players = [site, second].map(path => ({
    bytes: readFileSync(join(path, 'take.bin')), config: { ...read(join(path, 'config.json')), portraitId: 'mara' },
  }));
  const joined = share(players);
  writeFileSync(join(site, 'identity.bin'), joined.identity);
  writeFileSync(join(site, 'take.bin'), joined.players[0].bytes);
  save(config, joined.players[0].config);
  await exportTake(browser(), site, out, { width: 90, frames: [7] });
  const { sha256, ...record } = read(receipt);
  const replace = changes => {
    Object.assign(record.renderer.source, changes);
    save(receipt, { ...record, sha256: hash(JSON.stringify(record)) });
  };
  replace({ transportSha256: 'a'.repeat(64) });
  assert.equal((await verifyExport(out, site)).renderer.source.transportSha256, 'a'.repeat(64));
  replace({ rawSha256: 'a'.repeat(64) });
  await assert.rejects(verifyExport(out, site), /Changed WebGL2 source/);
  writeFileSync(join(site, 'identity.bin'), joined.identity.subarray(1));
  await assert.rejects(verifyExport(out, site), /identity checksum/);
});

test('optional project check compares the regenerated pack and the independent six-model seal', async t => {
  const { site, out, project } = fixture(t);
  const result = await exportTake(browser(), site, out, { width: 90, antialias: false, frames: [1, 2], project });
  assert.equal(result.renderer.take, takeDigest(project));
  assert.equal(result.renderer.samples, 0);
  assert.deepEqual(await verifyExport(out, site, { project }), result);
  writeFileSync(join(project, 'guides.npz'), 'different');
  await assert.rejects(verifyExport(out, site, { project }), /project seal/);
  writeFileSync(join(project, 'guides.npz'), 'fixture');
  const file = join(project, 'main.rg');
  writeFileSync(file, readFileSync(file, 'utf8').replace('12deg', '16deg'));
  await assert.rejects(verifyExport(out, site, { project }), /does not match/);
  writeFileSync(join(project, 'eyes.glb'), 'changed');
  await assert.rejects(verifyExport(out, site, { project }), /Changed model/);
});

test('bad dimensions, seek drift, cancellation or a changed source discard the whole stage', async t => {
  const { site, out, root, config } = fixture(t);
  const opts = { width: 90, frames: [9, 4, 10] };
  const before = readdirSync(root);
  await assert.rejects(exportTake(browser(), site, join(site, 'output'), opts), /outside/);
  await assert.rejects(exportTake(browser({ wrongSize: true }), site, out, opts), /buffer/);
  await assert.rejects(exportTake(browser({ drift: true }), site, out, opts), /Seek changed/);
  const ctrl = new AbortController();
  await assert.rejects(exportTake(browser(), site, out, { ...opts, signal: ctrl.signal, onFrame: () => ctrl.abort() }),
    { name: 'AbortError' });
  await assert.rejects(exportTake(browser(), site, out, { ...opts, onFrame: () =>
    save(config, { ...read(config), extra: true }) }), /changed during/);
  assert.deepEqual(readdirSync(root), before);
});

test('five-second WebGL2 output uses its own verified stream, soundtrack and sampled posters', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, async t => {
  const { site, out, receipt } = fixture(t);
  const gpu = browser();
  const opts = { width: 90, posters: [119, 0, 21] };
  const result = await exportTake(gpu, site, out, opts);
  assert.equal(gpu.requested.length, 123);
  assert.deepEqual(result.probes, [59, 0, 119]);
  assert.ok(existsSync(result.movie));
  assert.ok(!existsSync(join(out, 'build/native.mp4')));
  assert.equal(read(receipt).pictures.length, 120);
  const report = read(join(out, 'report.json'));
  assert.equal(report.verification.video.frames, 120);
  assert.equal(report.verification.audio.comparedSamples, 240000);
  assert.deepEqual(await verifyExport(out, site, { posters: opts.posters }), result);
  await assert.rejects(verifyExport(out, site, { frames: [0] }), /selection/);
  const file = join(out, 'build/webgl.video.manifest.json');
  const archive = read(file);
  archive.profile.renderer.backend = 'software';
  save(file, archive);
  await assert.rejects(verifyExport(out, site), /differs/);
});
