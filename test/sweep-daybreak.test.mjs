import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { format } from '../src/format.mjs';
import { estimateRender, prepareRender } from '../src/jobs.mjs';
import { core, hash, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const sources = new URL('../docs/examples/', import.meta.url);
const folder = new URL('../docs/benchmarks/demos/crown/', import.meta.url);
const movie = new URL('Daybreak.mp4', folder);
const report = JSON.parse(readFileSync(new URL('verification.json', folder)));
const read = path => readFileSync(new URL(path, sources), 'utf8');

test('Daybreak racks focus onto the stamens, lifts the pollen and opens the same Crown mesh', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-daybreak-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const source = read('crown.rg') + read('crown/daybreak.rg');
  assert.equal(format('main.rg', source), source);
  assert.equal(hash(source), report.mainSha256);
  writeFileSync(join(root, 'main.rg'), source);
  const project = loadProject(root);
  const shot = prepareRender(project, project.target('Daybreak'), { size: '960x540', temporal: 2, renderer: 'webgl' });
  const { work, frames } = estimateRender(shot);
  assert.equal(frames, 84);
  assert.equal(work.subframes, 168);
  assert.equal(work.lensViews, 336);
  const at = frame => shot.timeline.sample(core.frameTime(frame, shot.fps));
  const opening = at(0), halfway = at(38), finish = at(83);
  const flower = scene => scene.objects.find(o => o.id === 'flower').morph;
  assert.equal(core.triangleCount(flower(opening).rest), 30756);
  assert.ok(flower(opening).rest === flower(finish).rest);
  assert.deepEqual(flower(opening).amounts, [['spread', 0]]);
  assert.ok(Math.abs(flower(halfway).amounts[0][1] - 0.5) < 0.02);
  assert.deepEqual(flower(finish).amounts, [['spread', 1]]);
  assert.equal(shot.timeline.shutterAt(core.zero), report.render.shutterDegrees);
  const grains = scene => scene.objects.filter(o => o.id.startsWith('dust'));
  const heads = flower(opening).rest.filter(p => p.key === 'anthers' && p.color === '#ffc22d');
  const distance = (a, b) => Math.hypot(...a.map((x, i) => x - b[i]));
  assert.equal(grains(opening).length, 61);
  for (const grain of grains(opening)) {
    assert.ok(heads.some(head => distance(head.center, grain.position) < 0.003), grain.id);
  }
  assert.ok(grains(halfway).some(o => o.position[1] > 1 && o.scale > 0.4));
  assert.ok(grains(finish).every(o => o.position[1] > 0.9 && o.scale < 0.4));

  // Test the authored motion over the entire shot, separately from encoding.
  let previous = opening;
  for (let frame = 1; frame < frames; frame++) {
    const current = at(frame);
    assert.ok(flower(current).amounts[0][1] >= flower(previous).amounts[0][1]);
    assert.ok(current.view.lens.focus >= previous.view.lens.focus);
    const before = grains(previous);
    for (const [i, grain] of grains(current).entries()) {
      assert.equal(grain.id, before[i].id);
      assert.ok(grain.position[1] >= before[i].position[1]);
      assert.ok(distance(grain.position, before[i].position) < 0.1);
    }
    previous = current;
  }

  assert.equal(opening.view.lens.focus, 0.961);
  assert.equal(finish.view.lens.focus, 3.527);
  const { eye, target, lens } = at(10).view;
  const axis = target.map((x, i) => x - eye[i]);
  // The focal plane crosses the front anther's center at about 0.42 seconds.
  const pollen = heads[0].center;
  const depth = axis.reduce((sum, x, i) => sum + x * (pollen[i] - eye[i]), 0) / Math.hypot(...axis);
  assert.ok(Math.abs(lens.focus - depth) < 0.02);
  assert.ok(opening.light.panels.at(-1).at[2] < 0 && finish.light.panels.at(-1).at[2] > 0);
});

test('Daybreak matches the verified movie, ordered frames and stereo mix', () => {
  const bytes = readFileSync(movie);
  const { sha256, comparison, video, audio, warnings } = report.verification;
  assert.equal(hash(bytes), sha256);
  assert.equal(bytes.length, report.bytes);
  assert.equal(hash(readFileSync(new URL(report.strip.file, folder))), report.strip.sha256);
  assert.deepEqual([video.frames, video.width, video.height, video.rate], [84, 960, 540, '24']);
  assert.ok(comparison.digestInManifest && comparison.meanSSIM > 0.99 && comparison.minSSIM > 0.98);
  assert.equal(report.playback.distinctPngFrames, video.frames);
  assert.equal(report.playback.adjacentIdenticalDecodedFrames, 0);
  assert.equal(audio.comparedSamples, 168000);
  assert.ok(Math.abs(audio.decoded.loudnessLufs + 16) < 0.5);
  assert.deepEqual(audio.decoded.clippedSamples, [0, 0]);
  assert.deepEqual(warnings, []);
  const { glb } = report;
  assert.equal(glb.errors + glb.warnings, 0);
  assert.deepEqual([glb.cameraSamples, glb.pollenSamples, glb.weightSamples], [84, 61 * 84, 27 * 84]);
  for (const error of Object.values(glb.maxError)) assert.ok(error < 1e-6);
});

test('Daybreak decodes every video frame and has exactly 3.5 seconds of audio', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, () => {
  const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-threads', '1',
    '-count_frames', '-show_streams', '-of', 'json', fileURLToPath(movie)]));
  assert.equal(streams.length, 2);
  const [video, audio] = streams;
  assert.deepEqual([video.codec_name, video.pix_fmt, video.avg_frame_rate, Number(video.nb_read_frames)],
    ['h264', 'yuv420p', '24/1', 84]);
  assert.deepEqual([video.color_space, video.color_primaries, video.color_transfer, video.color_range],
    ['bt709', 'bt709', 'bt709', 'tv']);
  assert.deepEqual([audio.codec_name, audio.channels, audio.sample_rate, audio.time_base, audio.duration_ts],
    ['aac', 2, '48000', '1/48000', 168000]);
  for (const stream of streams) {
    assert.equal(Number(stream.start_time), 0);
    assert.equal(Number(stream.duration), 3.5);
    assert.ok(Number(stream.nb_read_frames) > 0);
  }
});
