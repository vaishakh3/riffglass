import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import test from 'node:test';
import { openProject } from 'riffglass';
import { decodeStill } from '../src/ingest.mjs';
import { graphics } from '../src/artifacts.mjs';
import { offlineDriver } from '../src/offline-webgl.mjs';
import { initializeProject } from '../src/templates.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-exposure-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), `
const camera = orthographic(point3(0m, 0m, 8m), point3(0m, 0m, 0m), height = 4m)
const mesh = box(0.43m, 0.61m, 0.32m).paint("#ffffff")
const moving = object3d("marker", mesh, at = point3(-2m, 0m, 0m)).motion([
  poseKey(0s, at = point3(-2m, 0m, 0m)), poseKey(120ms, at = point3(2m, 0m, 0m))
])
const fixedMarker = object3d("marker", mesh, at = point3(0.13m, 0.17m, 0m), yaw = 15deg)
const black = sceneShot(scene3d([moving], camera, background = "#000000"), duration = 120ms)
const red = sceneShot(scene3d([fixedMarker], camera, background = "#ff0000"), duration = 100ms)
video Shutter { sequence [black, red] }
video Inset {
  sequence [card("RIFF", "INSET", 300ms).overlay(compose([black, red]), at = 7ms, x = 0.1, y = 0.1, width = 0.5, height = 0.5)]
}
video GrayCard {
  sequence [sceneShot(scene3d([fixedMarker], camera, background = "#808080"), duration = 100ms)]
}
video Shift {
  sequence [black.withShutterTrack([shutterKey(0s, 0deg), shutterKey(100ms, 90deg, "linear")]),
    black.retime(2, 3).withShutter(360deg), red.retime(1, 2)]
}
video Overlap {
  sequence [black.withShutter(360deg).overlay(red.withShutter(0deg), at = 50ms, width = 0.5, height = 0.5)]
}
export Shift to "film/shift.mp4" at 10fps
export Overlap to "film/overlap.mp4" at 10fps
export Shutter to "film/shutter.mp4" at 10fps
export Inset to "film/inset.mp4" at 10fps
export GrayCard to "film/gray.mp4" at 10fps
`);
  const args = (...options) => [cli, 'render', ...options, '--project', root, '--json'];
  const run = (...options) => JSON.parse(execFileSync(process.execPath, args(...options), { encoding: 'utf8' }));
  const reject = (...options) => {
    const result = spawnSync(process.execPath, args(...options), { encoding: 'utf8' });
    assert.equal(result.status, 1);
    return JSON.parse(result.stderr);
  };
  return { root, run, reject, args, read: result => readFileSync(join(root, result.output)) };
}

function pngRow(bytes, y) {
  const width = bytes.readUInt32BE(16);
  const data = [];
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at);
    if (bytes.toString('ascii', at + 4, at + 8) === 'IDAT') data.push(bytes.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const rgba = inflateSync(Buffer.concat(data));
  const start = (width * 4 + 1) * y;
  assert.equal(rgba[start], 0);
  return Array.from({ length: width }, (_, x) => [...rgba.subarray(start + 1 + x * 4, start + 5 + x * 4)]);
}

test('preflights sampled rendering without writes and keeps exact shutter times inside picture and inset cuts', t => {
  const { root, run, reject, read } = fixture(t);
  const options = ['--size', '128x72', '--temporal', '4'];
  const plan = run('Shutter', ...options, '--frame', '1', '--check');
  assert.equal(plan.frames, 3);
  assert.deepEqual(plan.work, { frames: 1, subframes: 4, rasterPixels: 36_864, rgbaBytes: 36_864 });
  assert.deepEqual(plan.quality, { spatial: 1, temporal: 4, shutterDegrees: 180, rasterSize: [128, 72] });
  assert.deepEqual(plan.sampleTimes, ['41/400', '43/400', '9/80', '47/400']);
  assert.deepEqual(run('Inset', ...options, '--frame', '1', '--check').sampleTimes,
    ['827/8000', '881/8000', '187/1600', '989/8000']);
  const portrait = run('Shutter', '--preset', '1080p', '--portrait', '--spatial', '2', '--check');
  assert.deepEqual([portrait.width, portrait.height, ...portrait.quality.rasterSize], [1080, 1920, 2160, 3840]);
  assert.equal(reject('Shutter', '--preset', '4k', '--spatial', '2', '--check').code, 'RG405');
  assert.deepEqual(run('Shutter', ...options, '--renderer', 'webgl', '--frame', '1', '--check').sampleTimes, plan.sampleTimes);
  assert.equal(reject('Shutter', '--shutter', '90', '--check').code, 'RG405');
  assert.equal(reject('Shutter', '--preset', '4k', '--size', '640x360', '--check').code, 'RG405');
  assert.equal(existsSync(join(root, 'build')), false);

  const second = run('Shutter', ...options, '--frame', '2');
  assert.deepEqual(pngRow(read(second), 0)[0], [255, 0, 0, 255]);
  const before = run('Shutter', ...options, '--frame', '1');
  const original = read(before);
  assert.deepEqual(before.sampleTimes, plan.sampleTimes);
  assert.deepEqual(pngRow(original, 0)[0], [0, 0, 0, 255]);
  const range = run('Shutter', ...options, '--range', '0:3');
  assert.equal(before.output, `${range.sequence}/frame-000001.png`);
  writeFileSync(join(root, before.output), 'interrupted write');
  run('Shutter', ...options, '--range', '0:3');
  assert.deepEqual(read(before), original);
  assert.notEqual(run('Shutter', ...options, '--shutter', '90', '--frame', '1').output, before.output);
  const sharp = run('Shutter', '--size', '128x72', '--frame', '1');
  const bright = raster => pngRow(raster, 36).map(([r]) => r);
  assert.ok(bright(original).filter(Boolean).length > bright(read(sharp)).filter(Boolean).length);
  assert.ok(bright(original).some(value => value > 0 && value < Math.max(...bright(read(sharp)))));

  const edge = run('Shutter', '--size', '128x72', '--frame', '2');
  const aa = run('Shutter', '--size', '128x72', '--frame', '2', '--spatial', '2');
  const green = raster => pngRow(raster, 35).map(([, g]) => g);
  assert.ok(green(read(aa)).some(value => value > 0 && value < Math.max(...green(read(edge)))));
});

test('a keyed shutter follows edits, stops at inset cuts and matches the JavaScript still APIs', t => {
  const { root, run, read } = fixture(t);
  const options = ['--temporal', '4', '--shutter', '108', '--size', '128x72'];
  const render = (target, frame, ...extra) => run(target, ...options, '--frame', String(frame), ...extra);
  const film = openProject(root).film('Shift');
  const track = [0, 1, 2, 3].map(i => render('Shift', i, '--check'));
  assert.deepEqual(track.map(r => r.frameShutterDegrees), [0, 90, 360, 108]);
  assert.equal(track[0].quality.shutterDegrees, 108);
  assert.equal(track[0].quality.shutterTrack, true);
  // At 100 ms only 20 ms survive, shorter than 90 degrees at 10 Hz.
  assert.deepEqual(track[0].sampleTimes, ['0', '0', '0', '0']);
  assert.deepEqual(track[1].sampleTimes, ['41/400', '43/400', '9/80', '47/400']);
  assert.deepEqual(track[2].sampleTimes, ['17/80', '19/80', '21/80', '23/80']);
  assert.deepEqual(track[3].sampleTimes, ['243/800', '249/800', '51/160', '261/800']);
  const plan = render('Overlap', 0, '--check');
  assert.deepEqual(plan.sampleTimes, ['1/160', '3/160', '1/32', '7/160']);
  assert.equal(plan.frameShutterDegrees, 360);
  assert.deepEqual(render('Overlap', 1, '--check').sampleTimes, track[1].sampleTimes);
  const sharp = run('Shift', '--size', '128x72', '--frame', '0', '--check');
  assert.deepEqual(sharp.sampleTimes, ['0']);
  assert.equal(sharp.quality.shutterTrack, undefined);
  for (const i of [2, 0, 1, 3]) {
    const still = render('Shift', i, '--spatial', '2');
    assert.deepEqual(still.sampleTimes, track[i].sampleTimes);
    const sampling = { spatial: 2, temporal: 4, shutter: 108 };
    assert.deepEqual(read(still), film.framePng(i, 128, 72, sampling));
    assert.deepEqual(Buffer.from(decodeStill(read(still), 128).pixels),
      Buffer.from(film.frame(i, 128, 72, sampling).pixels));
  }
  const sampled = render('Shift', 0);
  assert.deepEqual(read(sampled), film.framePng(0, 128, 72));
  assert.throws(() => film.framePng(1, 128, 72, { temporal: 33 }), { code: 'RG405' });
  assert.throws(() => film.frame(1, 128, 72, { shutter: 250 }), { code: 'RG405' });
  for (const shutter of [90, 360, 90]) {
    const png = film.framePng(3, 128, 72, { temporal: 2, shutter });
    assert.deepEqual(png, read(run('Shift', '--frame', '3', '--size', '128x72', '--temporal', '2', '--shutter', String(shutter))));
  }
  const sharpPath = sampled.output;
  const main = join(root, 'main.rg');
  writeFileSync(main, readFileSync(main, 'utf8').replace('shutterKey(0s, 0deg)', 'shutterKey(0s, 240deg)'));
  const changed = render('Shift', 0);
  assert.notEqual(changed.output, sharpPath);
  assert.notDeepEqual(read(changed), read(sampled));
});

test('shutter diagnostics reject invalid angles, tracks, units and subjects', t => {
  const { root } = fixture(t);
  const main = join(root, 'main.rg');
  const initial = readFileSync(main, 'utf8');
  for (const [shot, code] of [
    ['red.withShutter(360.1deg)', 'RG308'], ['red.withShutter(-1deg)', 'RG308'],
    ['red.withShutterTrack([shutterKey(1s, 15deg), shutterKey(1s, 54deg)])', 'RG308'],
    ['red.withShutterTrack([shutterKey(1s, -1deg)])', 'RG308'],
    ['red.withShutterTrack([shutterKey(1s, 180deg, "bounce")])', 'RG308'],
    ['card("A", "", 1s).withShutter(180deg)', 'RG305'],
    ['red.withShutter(180ms)', 'RG204'],
  ]) {
    writeFileSync(main, initial + '\nvideo Bad { sequence [' + shot + '] }\nexport Bad to "film/bad.mp4" at 24fps\n');
    assert.throws(() => openProject(root).film('Bad'), { code }, shot);
  }
});

test('linear exposure weights transparent samples by coverage and resolves spatial and temporal samples together', () => {
  const frame = graphics.exposure(1, 1, 2);
  const sample = Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 0, 0, 0, 255, 255, 0, 0, 0, 0]);
  frame.add(sample);
  frame.add(new Uint8Array(16));
  assert.deepEqual([...frame.resolve()], [188, 0, 188, 64]);
  assert.throws(() => frame.add(new Uint8Array(4)), RangeError);
});

test('Mesa has an independent Linux WebGL profile and leaves WebGPU and other platforms alone', () => {
  const webgl = offlineDriver('webgl', 'mesa', 'linux');
  assert.equal(webgl.key, 'mesa');
  assert.ok(webgl.args.includes('--use-angle=gl-egl'));
  assert.deepEqual(webgl.env, { EGL_PLATFORM: 'surfaceless', LIBGL_ALWAYS_SOFTWARE: '1' });
  assert.deepEqual(offlineDriver('webgl', 'mesa', 'darwin'), { key: false, args: [] });
  for (const engine of ['webgl', 'webgpu']) {
    assert.equal(offlineDriver(engine, '1', 'linux').key, true);
    assert.equal(offlineDriver(engine, '', 'linux').key, false);
  }
  assert.deepEqual(offlineDriver('webgpu', 'mesa', 'linux'), offlineDriver('webgpu', '', 'linux'));
});

test('Mesa and automatic WebGL cache separate shutters and each can resume without a browser', {
  skip: process.platform !== 'linux' || !process.env.RIFFGLASS_CHROME || process.env.RIFFGLASS_MESA_TEST !== '1',
}, t => {
  const { args, read } = fixture(t);
  const render = mode => JSON.parse(execFileSync(process.execPath,
    args('Shutter', '--renderer', 'webgl', '--chrome', process.env.RIFFGLASS_CHROME, '--size', '160x90',
      '--temporal', '4', '--frame', '0'), { encoding: 'utf8', env: { ...process.env, RIFFGLASS_GPU: mode } }));
  const auto = render('');
  const mesa = render('mesa');
  assert.ok(auto.browserStarted && mesa.browserStarted);
  assert.match(mesa.renderer.device, /llvmpipe/i);
  assert.equal(mesa.renderer.samples, auto.renderer.samples);
  const a = decodeStill(read(auto), 256).pixels;
  const b = decodeStill(read(mesa), 256).pixels;
  assert.equal(a.length, b.length);
  assert.ok(a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length < 1);
  for (const [mode, first] of [['', auto], ['mesa', mesa]]) {
    const again = render(mode);
    assert.equal(again.browserStarted, false);
    assert.equal(again.reusedFrames, 1);
    assert.deepEqual(again.renderer, first.renderer);
    assert.equal(again.output, first.output);
  }
});

test('WebGL resolves a moving shutter inside a cut, supersamples and reuses complete frames, including software insets', {
  skip: !process.env.RIFFGLASS_CHROME || process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, t => {
  const { root, run, read } = fixture(t);
  const chrome = ['--renderer', 'webgl', '--chrome', process.env.RIFFGLASS_CHROME];
  const options = ['--size', '128x72', '--spatial', '2', '--temporal', '4'];
  const render = (...args) => run('Shutter', ...chrome, ...options, ...args);
  const range = render('--range', '0:3');
  assert.equal(range.reusedFrames, 0);
  assert.equal(range.renderer.backend, 'webgl2');
  const frame = index => {
    const path = join(root, range.sequence, `frame-00000${index}.png`);
    const { width, height, pixels } = decodeStill(readFileSync(path), 256);
    assert.deepEqual([width, height], [128, 72]);
    return pixels;
  };
  const moving = frame(0);
  const edge = frame(1);
  assert.deepEqual([...edge.subarray(0, 4)], [0, 0, 0, 255]);
  assert.deepEqual([...frame(2).subarray(0, 4)], [255, 0, 0, 255]);
  // The white marker is just under one sample spacing wide. A quarter of the
  // brightness of a fully covered pixel still has more than half its sRGB code.
  const sharp = run('Shutter', ...chrome, '--size', '128x72', '--frame', '0');
  const row = pixels => Array.from({ length: 128 }, (_, x) => pixels[(36 * 128 + x) * 4]);
  const reference = row(decodeStill(read(sharp), 256).pixels);
  const quarter = graphics.srgb(graphics.linear[Math.max(...reference)] / 4);
  assert.ok(row(moving).filter(value => Math.abs(value - quarter) <= 1).length >= 12);
  assert.ok(row(moving).filter(Boolean).length > 3 * reference.filter(Boolean).length);
  const cache = render('--frame', '1');
  assert.deepEqual(cache.sampleTimes, ['41/400', '43/400', '9/80', '47/400']);
  assert.equal(cache.reusedFrames, 1);
  assert.equal(cache.browserStarted, false);
  assert.notEqual(cache.output, sharp.output);
  const inset = ['Inset', ...options, '--frame', '1'];
  const layered = run(...inset, ...chrome);
  assert.equal(layered.renderer.layeredCompositing, 'software-linear-srgb');
  assert.deepEqual(read(layered), read(run(...inset)));
});

test('independently decodes proxy, portrait HD and 4K delivery and verifies quality-aware reuse', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, t => {
  const { root, run } = fixture(t);
  const profiles = [
    [['--preset', 'proxy', '--spatial', '2', '--temporal', '4'], [480, 270]],
    [['--preset', '1080p', '--portrait'], [1080, 1920]],
    [['--preset', '4k'], [3840, 2160]],
  ];
  const outputs = new Set();
  for (const [settings, dimensions] of profiles) {
    const result = run('Shutter', ...settings);
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-of', 'json', join(root, result.output)]));
    const video = probe.streams.find(stream => stream.codec_type === 'video');
    const audio = probe.streams.find(stream => stream.codec_type === 'audio');
    assert.deepEqual([video.width, video.height], dimensions);
    assert.deepEqual([video.codec_name, video.pix_fmt, video.color_space, video.color_primaries, video.color_transfer, video.color_range,
      video.nb_read_frames], ['h264', 'yuv420p', 'bt709', 'bt709', 'bt709', 'tv', '3']);
    assert.deepEqual([audio.codec_name, audio.profile, audio.sample_rate, audio.channels], ['aac', 'LC', '48000', 2]);
    const manifest = JSON.parse(readFileSync(join(root, result.manifest)));
    assert.deepEqual(manifest.profile.quality, result.quality);
    assert.equal(run('Shutter', ...settings).reusedDelivery, true);
    outputs.add(result.output);
  }
  assert.equal(outputs.size, 3);
  const gray = run('GrayCard', '--size', '128x72');
  const decoded = execFileSync('ffmpeg', ['-v', 'error', '-i', join(root, gray.output),
    '-map', '0:v:0', '-frames:v', '1', '-pix_fmt', 'yuv420p', '-f', 'rawvideo', 'pipe:1']);
  const linear = ((128 / 255 + 0.055) / 1.055) ** 2.4;
  const limitedLuma = Math.round(16 + 219 * (1.099 * linear ** 0.45 - 0.099));
  assert.ok(Math.abs(decoded[0] - limitedLuma) <= 2, `Decoded luma ${decoded[0]} should be near ${limitedLuma}.`);
});

test('a render shared among processor cores writes the same frames, and falls back when the project on disk has changed', async t => {
  const { loadProject } = await import('../src/project.mjs');
  const { render } = await import('../src/jobs.mjs');
  const frames = (workers, change) => {
    const { root } = fixture(t);
    writeFileSync(join(root, 'main.rg'), readFileSync(join(root, 'main.rg'), 'utf8').replace('"film/shutter.mp4" at 10fps', '"film/shutter.mp4" at 50fps')
      .replace('sequence [black, red]', 'sequence [black.withShutterTrack([shutterKey(0s, 250deg), shutterKey(100ms, 20deg)]), red]'));
    const project = loadProject(root);
    // A worker loads the project from disk; after this edit it loads a different film and must not answer for this one.
    if (change) writeFileSync(join(root, 'main.rg'), readFileSync(join(root, 'main.rg'), 'utf8').replace('"#ff0000"', '"#00ff00"'));
    process.env.RIFFGLASS_RENDER_WORKERS = workers;
    t.after(() => delete process.env.RIFFGLASS_RENDER_WORKERS);
    const result = render(project, project.target('Shutter'), { range: '0:9', size: '160x90', temporal: 3 });
    return Array.from({ length: 9 }, (_, index) => readFileSync(join(root, result.sequence, `frame-${String(index).padStart(6, '0')}.png`)).toString('base64'));
  };
  const alone = frames('1');
  assert.equal(new Set(alone).size > 2, true);
  assert.deepEqual(frames('3'), alone);
  assert.deepEqual(frames('3', true), alone);
});

test('32 shutter samples preserve the cut, frame limits, estimates and still bytes', t => {
  const { root, run, read, reject } = fixture(t);
  const settings = ['--size', '128x72', '--frame', '1'];
  const args = [...settings, '--temporal', '32', '--shutter', '360'];
  const estimate = run('Shutter', ...args, '--check');
  assert.equal(estimate.work.subframes, 32);
  assert.equal(estimate.work.rasterPixels, 32 * 128 * 72);
  assert.equal(estimate.sampleTimes.length, 32);
  assert.equal(estimate.sampleTimes[0], '321/3200');
  assert.equal(estimate.sampleTimes.at(-1), '383/3200');
  const image = run('Shutter', ...args);
  assert.deepEqual(image.sampleTimes, estimate.sampleTimes);
  assert.deepEqual(read(image), openProject(root).film('Shutter').framePng(1, 128, 72, { temporal: 32, shutter: 360 }));
  assert.equal(reject('Shutter', ...settings, '--temporal', '33', '--check').code, 'RG405');
});

for (const renderer of ['webgl', 'webgpu']) {
  test(renderer + ' integrates a dense shutter before the next cut and reuses the same pixels', {
    skip: !process.env.RIFFGLASS_CHROME || (renderer === 'webgpu' ? process.env.RIFFGLASS_WEBGPU_TEST : process.env.RIFFGLASS_MEDIA_TEST) !== '1',
  }, t => {
    const { run, read } = fixture(t);
    const args = ['--size', '128x72', '--frame', '1', '--temporal', '32'];
    const gpu = ['--renderer', renderer, '--chrome', process.env.RIFFGLASS_CHROME];
    const a = run('Shift', ...args);
    const b = run('Shift', ...args, ...gpu);
    assert.equal(b.frameShutterDegrees, 90);
    assert.equal(b.sampleTimes.length, 32);
    assert.deepEqual(b.sampleTimes, a.sampleTimes);
    assert.equal(run('Shift', ...args, ...gpu).reusedFrames, 1);
    const pixels = image => decodeStill(read(image), 128).pixels;
    const x = pixels(a), y = pixels(b);
    let total = 0, moving = 0;
    for (let i = 0; i < x.length; i += 4) {
      total += Math.abs(x[i] - y[i]);
      assert.equal(y[i], y[i + 1]);
      if (y[i] > 32 && y[i] < 250) moving++;
    }
    assert.ok(moving > 50);
    assert.ok(total / (128 * 72) < 1.5);
  });
}
