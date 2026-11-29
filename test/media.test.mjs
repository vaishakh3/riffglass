import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { framePng, mixWav, png } from '../src/artifacts.mjs';
import { core, hash, loadProject } from '../src/project.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args]);

function importedFilm(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-media-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args, '--project', root, '--json']));
  run('init', '--template', 'motion');
  ffmpeg('-f', 'lavfi', '-i', 'color=c=red:s=128x72:r=24:d=1',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1',
    '-vf', "drawbox=color=blue:t=fill:enable='gte(t,0.5)'",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(root, 'footage.mp4'));
  ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=0.5',
    '-c:a', 'pcm_s16le', join(root, 'voice.wav'));
  const pixels = Uint8Array.from({ length: 4 * 16 * 9 }, (_, i) => [17, 221, 182, 160][i % 4]);
  writeFileSync(join(root, 'slate.png'), png({ width: 16, height: 9, pixels }));
  ffmpeg('-i', join(root, 'slate.png'), '-frames:v', '1', join(root, 'slate.jpg'));
  const film = run('ingest', 'footage.mp4');
  const voice = run('ingest', 'voice.wav');
  const slate = run('ingest', 'slate.png');
  assert.equal(run('ingest', 'slate.jpg').kind, 'image');
  assert.equal(run('ingest', 'footage.mp4').sha256, film.sha256);
  assert.equal(film.frames, 30);
  assert.equal(voice.samples, 24_000);
  writeFileSync(join(root, 'main.rg'), `
input reel: Media = mediaFile("${film.output}")
input voice: Media = mediaFile("${voice.output}")
input slate: Media = mediaFile("${slate.output}")
video FirstCut {
  let section = footage(reel, sound = false).trim(250ms, 750ms).narrate(voice, at = 125ms, pan = -1)
  sequence [still(slate, duration = 250ms), compose([section]).retime(2)]
}
video SecondCut {
  let alternate = footage(reel).trim(500ms, 1s).withCaption("ALTERNATE CUT")
  sequence [alternate, still(slate, duration = 500ms)]
}
export FirstCut to "first.mp4" at 48fps
export SecondCut to "second.mp4" at 30fps
`);
  return { root, run, film, voice, slate };
}

const mediaEnabled = process.env.RIFFGLASS_MEDIA_TEST === '1';

test('materializes real media, seeks retimed pictures and produces a decoded narrated film', { skip: !mediaEnabled }, t => {
  const { root, run, film, voice, slate } = importedFilm(t);
  const project = loadProject(root);
  const plan = project.plan(project.target('FirstCut'));
  const edit = core.timeline(plan.value);
  assert.equal(core.show(edit.duration), '1/2');
  assert.deepEqual(Object.keys(plan.inputs).sort(), [film.output, voice.output, slate.output].sort());
  assert.equal(core.show(edit.audio[0].start), '5/16');
  assert.equal(core.show(edit.audio[0].end), '1/2');
  const rendered = [18, 0, 12, 23].map(frame => run('render', 'FirstCut', '--frame', String(frame), '--size', '128x72'));
  assert.deepEqual(rendered.map(frame => frame.frame), [18, 0, 12, 23]);
  for (const { frame, output } of rendered) {
    assert.equal(hash(readFileSync(join(root, output))), hash(framePng(edit.sample(core.frameTime(frame, plan.fps)), 128, 72)));
  }
  const decoded = ffmpeg('-i', join(root, rendered[1].output), '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1');
  assert.deepEqual([...decoded.subarray(0, 4)], [17, 221, 182, 160]);
  const pixel = time => edit.sample(core.decimal(time)).picture.pixels.subarray(0, 4);
  assert.ok(pixel(0.25)[0] > 240 && pixel(0.25)[2] < 10);
  assert.ok(pixel(0.375)[2] > 240 && pixel(0.375)[0] < 10);
  const samples = mixWav(edit).subarray(44);
  assert.equal(samples.length / 4, 24_000);
  assert.ok(samples.subarray(0, 15_000 * 4).every(sample => sample === 0));
  assert.notEqual(samples.readInt16LE(15_032 * 4), 0);
  for (let i = 2; i < samples.length; i += 4) assert.equal(samples.readInt16LE(i), 0);
  const splits = [core.zero, core.fraction(1n, 3n), core.fraction(5n, 12n), edit.duration];
  const parts = splits.slice(1).map((until, i) => mixWav(edit, 48_000, splits[i], until).subarray(44));
  assert.deepEqual(Buffer.concat(parts), samples);

  function decodeDelivery(target, expectedFrames, expectedDuration) {
    const delivery = run('render', target, '--size', '128x72');
    const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams',
      '-of', 'json', join(root, delivery.output)]));
    assert.equal(streams[0].codec_name, 'h264');
    assert.equal(Number(streams[0].nb_read_frames), expectedFrames);
    assert.equal(Number(streams[0].duration), expectedDuration);
    assert.equal(streams[1].codec_name, 'aac');
    assert.equal(streams[1].sample_rate, '48000');
    assert.equal(streams[1].channels, 2);
    assert.equal(Number(streams[1].duration), expectedDuration);
    return delivery;
  }
  const first = decodeDelivery('FirstCut', 24, 0.5);
  assert.deepEqual(readFileSync(join(root, first.audio)).subarray(44), samples);
  decodeDelivery('SecondCut', 30, 1);
  const alternate = core.timeline(project.plan(project.target('SecondCut')).value);
  assert.ok(mixWav(alternate).subarray(44, 2000).some(byte => byte !== 0));
  assert.equal(alternate.sample(core.zero).caption, 'ALTERNATE CUT');
  assert.equal(alternate.sample(core.decimal(0.5)).caption, undefined);

  const filename = join(root, film.output);
  const original = readFileSync(filename);
  original[original.length - 1] ^= 1;
  writeFileSync(filename, original);
  assert.throws(() => loadProject(root).plan(project.target('FirstCut')), { code: 'RG409' });
});
