import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { framePng, mixWav, png } from '../src/artifacts.mjs';
import { core, hash, loadProject, validateTake } from '../src/project.mjs';
import { decodeMedia } from '../src/media-format.mjs';
import { serveStudio } from '../src/studio/server.mjs';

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

test('embeds imported game sounds and delivers a trimmed, retimed stereo take without its source media', {
  skip: !mediaEnabled,
}, t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-game-audio-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args, '--project', root, '--json']));
  run('init', '--template', 'game');
  const source = join(root, 'relay.wav');
  ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=780:sample_rate=48000:duration=0.4', '-c:a', 'pcm_s16le', source);
  const imported = run('ingest', 'relay.wav');
  const filename = join(root, 'main.rg');
  writeFileSync(filename, `
sound Relay = soundFile("${imported.output}")
record State(active: Bool)
system stepGate(state: State, input: GridInput) -> State {
    if !state.active && input.action {
        playSound(Relay, gain = 0.75, pan = -1)
        return State(true)
    }
    return state
}
fn drawGate(state: State) -> List<Tile> { return [tile(0, 0, "#caff69")] }
game Gate {
    width = 2
    height = 2
    tickRate = 8
    initial = State(false)
    step = stepGate
    draw = drawGate
}
export Gate to "gate.html"
input tape = takeFile("takes/final.take")
video RelayCut {
    sequence [tape.window(150ms, 950ms).retime(2)]
}
export RelayCut to "relay.mp4" at 30fps
`);
  writeFileSync(join(root, 'route.json'), JSON.stringify({ commands: [{ ticks: 1, keys: ['action'] }, { ticks: 7, keys: [] }] }));
  const built = run('play', 'Gate');
  const capture = run('capture', 'Gate', '--input', 'route.json');
  assert.equal(capture.audioCues, 1);
  assert.equal(run('replay', 'Gate', capture.replay).ticks, 8);
  const take = JSON.parse(readFileSync(join(root, capture.output), 'utf8'));
  assert.ok(readFileSync(built.file, 'utf8').includes(take.audio.sounds[0][1].pcm));
  assert.deepEqual(take.audio.cues, [{ id: 'main.rg#Relay', tick: 1, gain: 0.75, pan: -1 }]);
  assert.equal(take.audio.sounds[0][1].samples, imported.samples);
  rmSync(join(root, imported.output));
  rmSync(source);
  const project = loadProject(root);
  assert.throws(() => project.game('Gate'), { code: 'RG402' });
  const edit = core.timeline(project.plan(project.target('RelayCut')).value);
  assert.equal(core.show(edit.audio[0].sourceStart), '1/40');
  assert.equal(core.show(edit.audio[0].end), '3/16');
  assert.equal(core.show(edit.audio[0].speed), '2');
  const pcm = mixWav(edit).subarray(44);
  assert.ok(pcm.subarray(0, 128).some(byte => byte !== 0));
  assert.ok(pcm.subarray(48_000 * 3 / 16 * 4).every(byte => byte === 0));
  for (let offset = 2; offset < pcm.length; offset += 4) assert.equal(pcm.readInt16LE(offset), 0);
  const delivery = run('render', 'RelayCut', '--size', '128x72');
  assert.deepEqual(readFileSync(join(root, delivery.audio)).subarray(44), pcm);
  const decoded = ffmpeg('-i', join(root, delivery.output), '-map', '0:a:0', '-t', '0.1', '-f', 's16le', 'pipe:1');
  let leftPeak = 0;
  let rightPeak = 0;
  for (let offset = 0; offset < decoded.length; offset += 4) {
    leftPeak = Math.max(leftPeak, Math.abs(decoded.readInt16LE(offset)));
    rightPeak = Math.max(rightPeak, Math.abs(decoded.readInt16LE(offset + 2)));
  }
  assert.ok(leftPeak > 1000 && rightPeak < leftPeak / 20);
  take.audio.cues[0].id = 'unbound';
  assert.throws(() => validateTake(take, capture.output), { code: 'RG305', message: /game sound cue/ });
});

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

test('imports a numbered alpha sequence at an exact rate and rejects incomplete or mixed-size batches', { skip: !mediaEnabled }, t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-sequence-profile-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'frames'));
  const frame = (id, width = 16, height = 9) => {
    const pixels = Uint8Array.from({ length: width * height * 4 }, (_, i) => [id, 221, 182, 160][i % 4]);
    writeFileSync(join(root, 'frames', `plate-${1000 + id}.png`), png({ width, height, pixels }));
  };
  frame(2);
  frame(1);
  frame(4, 8, 9);
  const importRange = (count, rate = '30000/1001', pattern = 'frames/plate-%04d.png') => spawnSync(process.execPath,
    [cli, 'ingest-sequence', pattern, '--first', '1001', '--count', String(count), '--rate', rate, '--project', root, '--json'],
    { encoding: 'utf8' });
  const imported = importRange(2);
  assert.equal(imported.status, 0, imported.stderr);
  const asset = JSON.parse(imported.stdout);
  assert.deepEqual([asset.kind, asset.first, asset.frames, asset.rate, asset.samples], ['sequence', 1001, 2, '30000/1001', 0]);
  const files = () => readdirSync(join(root, 'media', 'objects'));
  const saved = files();
  const bytes = readFileSync(join(root, asset.output));
  assert.equal(hash(bytes), asset.sha256);
  assert.equal(JSON.parse(importRange(2, '60000/2002').stdout).sha256, asset.sha256);
  const media = decodeMedia(bytes);
  assert.deepEqual([...media.picture(0).pixels.subarray(0, 4)], [1, 221, 182, 160]);
  assert.deepEqual([...media.picture(1).pixels.subarray(0, 4)], [2, 221, 182, 160]);
  const broken = [
    [importRange(4), 'RG402', /plate-1003\.png/],
    [importRange(2, '30000/0'), 'RG409', /positive sequence frame rate/],
    [importRange(2, '24', '../frames/plate-%04d.png'), 'RG401', /sequence frame/],
    [importRange(2, '24', 'frames/%04d-%d.png'), 'RG409', /one numbered/],
  ];
  frame(3);
  broken.push([importRange(4), 'RG409', /plate-1004\.png.*same 16 × 9/]);
  writeFileSync(join(root, 'frames/plate-1003.png'), 'damaged picture');
  broken.push([importRange(3), 'RG409', /one readable PNG image|Could not import/]);
  for (const [result, code, message] of broken) {
    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stderr).code, code);
    assert.match(result.stderr, message);
  }
  assert.deepEqual(files(), saved);

  for (const index of [1001, 1002]) {
    ffmpeg('-i', join(root, 'frames', `plate-${index}.png`), '-frames:v', '1', join(root, 'frames', `jpeg-${index}.jpg`));
  }
  const jpeg = importRange(2, '25', 'frames/jpeg-%d.jpg');
  assert.equal(jpeg.status, 0, jpeg.stderr);
  const opaque = decodeMedia(readFileSync(join(root, JSON.parse(jpeg.stdout).output)));
  assert.equal(opaque.picture(1).pixels[3], 255);
});

// Locator.evaluate only times out while locating the element. Bound the actual
// media promises as well, and surface the player state if Chrome stops responding.
const playerTimeout = 8_000;
async function playCut(video, { name, timeout }) {
  // Chrome can autoplay a standalone MP4. Let this short cut buffer before
  // seeking so the initial playback cannot reach the end during the check.
  video.autoplay = false;
  video.preload = 'auto';
  video.pause();
  video.muted = true;

  const events = new AbortController();
  const once = { once: true, signal: events.signal };
  const next = type => new Promise(resolve => video.addEventListener(type, resolve, once));
  let phase = 'buffer', timer;
  const failure = new Promise((_, reject) => {
    const fail = () => reject(new Error(name + ' failed to ' + phase + ' at ' + video.currentTime +
      's, readyState ' + video.readyState + ', seeking ' + video.seeking + ', paused ' + video.paused +
      (video.error ? ', media error ' + video.error.code + ' ' + video.error.message : ', timeout after ' + timeout + ' ms')));
    if (video.error) return fail();
    video.addEventListener('error', fail, once);
    timer = setTimeout(fail, timeout);
  });
  try {
    if (video.error || video.readyState < video.HAVE_FUTURE_DATA) await Promise.race([failure, next('canplay')]);
    phase = 'seek';
    const sought = next('seeked');
    const target = 0.17;
    video.currentTime = target;
    await Promise.race([failure, sought]);
    const delta = Math.abs(video.currentTime - target);
    if (video.seeking || !Number.isFinite(delta) || delta > 1001 / 60000) {
      throw new Error(name + ' missed the 0.17s seek by more than half a frame at 30000/1001 fps.');
    }
    phase = 'play';
    await Promise.race([failure, video.play()]);
    phase = 'advance past 0.25s';
    while (!(video.currentTime > 0.25)) await Promise.race([failure, next('timeupdate')]);
    return [video.videoWidth, video.videoHeight];
  } finally {
    clearTimeout(timer);
    events.abort();
    video.pause();
  }
}

test('Studio player reports stalled seeks, decoder errors and blocked playback', { timeout: 2_000 }, async () => {
  const player = () => Object.assign(new EventTarget(), {
    HAVE_FUTURE_DATA: 3, readyState: 4, pause() {}, play: () => Promise.reject(new Error('play failed')),
  });
  const options = { name: 'cut.mp4', timeout: playerTimeout };
  await assert.rejects(playCut(player(), { ...options, timeout: 25 }), /cut\.mp4 failed to seek .*timeout/);
  const broken = player();
  broken.error = { code: 3, message: 'decode' };
  await assert.rejects(playCut(broken, options), /media error 3 decode/);
  const rejected = player();
  const attempt = playCut(rejected, options);
  rejected.dispatchEvent(new Event('seeked'));
  await assert.rejects(attempt, /play failed/);
  const stalled = player();
  stalled.play = () => new Promise(() => {});
  const playback = playCut(stalled, { ...options, timeout: 25 });
  stalled.dispatchEvent(new Event('seeked'));
  await assert.rejects(playback, /cut\.mp4 failed to play .*timeout/);
  const frozen = player();
  frozen.play = async () => {};
  const progression = playCut(frozen, { ...options, timeout: 25 });
  frozen.dispatchEvent(new Event('seeked'));
  await assert.rejects(progression, /failed to advance past 0\.25s .*timeout/);
});

test('edits footage, fractional-rate sequence and narration in Studio and decodes both deliveries', {
  skip: !mediaEnabled, timeout: 60_000,
}, async t => {
  let stage = 'source imports', studio;
  // node:test runs after hooks in registration order. Release the project's
  // open files before removing it, including on a failed Studio request.
  t.after(async () => {
    if (!t.passed) t.diagnostic('Last Studio media stage: ' + stage);
    await studio?.close();
  });
  const { root, run, film, voice } = importedFilm(t);
  const originals = join(root, 'sequence');
  mkdirSync(originals);
  const colors = Array.from({ length: 12 }, (_, index) => [11 + 12 * index, 211 - 8 * index, 24 + 16 * index, 144 + 6 * index]);
  for (const [index, rgba] of colors.entries()) {
    const pixels = Uint8Array.from({ length: 16 * 9 * 4 }, (_, i) => rgba[i % 4]);
    writeFileSync(join(originals, `titles-${1001 + index}.png`), png({ width: 16, height: 9, pixels }));
  }
  const artwork = run('ingest-sequence', 'sequence/titles-%04d.png', '--first', '1001', '--count', '12', '--rate', '30000/1001');
  writeFileSync(join(root, 'main.rg'), `
input reel: Media = mediaFile("${film.output}")
input narration: Media = mediaFile("${voice.output}")
input artwork: Media = mediaFile("${artwork.output}")
const sourceRate = rate(30000, 1001)
video SequenceCut {
    let footageSection = footage(reel, sound = false).trim(0s, seconds(15, sourceRate))
    let art = imageSequence(artwork).trim(seconds(2, sourceRate), seconds(10, sourceRate))
    let cut = compose([art]).retime(2).narrate(narration, at = seconds(1, sourceRate), pan = -1)
    sequence [footageSection, cut]
}
video PortraitCut {
    let art = imageSequence(artwork).trim(seconds(1, sourceRate), seconds(6, sourceRate))
    let opening = footage(reel, sound = false).trim(0s, seconds(5, sourceRate)).overlay(art, at = 0s)
    let reveal = footage(reel).trim(seconds(15, sourceRate), seconds(25, sourceRate)).withCaption("SECOND CUT")
    sequence [opening, reveal]
}
export SequenceCut to "sequence.mp4" at rate(30000, 1001)
export PortraitCut to "portrait.mp4" at rate(30000, 1001)
`);
  rmSync(originals, { recursive: true });
  const project = loadProject(root);
  const plan = project.plan(project.target('SequenceCut'));
  const timeline = core.timeline(plan.value);
  const { frameTime, fraction, show } = core;
  assert.equal(show(timeline.duration), '19019/30000');
  assert.deepEqual(Object.keys(plan.inputs).sort(), [film.output, voice.output, artwork.output].sort());
  const at = time => [...timeline.sample(time).picture.pixels.subarray(0, 4)];
  assert.deepEqual(at(fraction(31n * 1001n - 1n, 60000n)), colors[2]);
  assert.deepEqual(at(fraction(31n * 1001n, 60000n)), colors[3]);
  stage = 'sequence frame and audio checks';
  const expected = new Map();
  for (const frame of [18, 15, 17, 16]) {
    const out = run('render', 'SequenceCut', '--frame', String(frame), '--size', '128x72');
    const bytes = readFileSync(join(root, out.output));
    expected.set(frame, hash(bytes));
    const rgba = ffmpeg('-i', join(root, out.output), '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1');
    assert.deepEqual([...rgba.subarray(0, 4)], colors[2 + (frame - 15) * 2]);
    assert.deepEqual(bytes, framePng(timeline.sample(frameTime(frame, plan.fps)), 128, 72));
  }
  const pcm = mixWav(timeline).subarray(44);
  const audioStart = Number(frameTime(16, plan.fps).n * 48_000n / frameTime(16, plan.fps).d);
  assert.equal(pcm.length / 4, 30_430);
  assert.ok(pcm.subarray(0, audioStart * 4).every(value => value === 0));
  assert.ok(pcm.subarray(audioStart * 4).some(value => value !== 0));
  for (let offset = 2; offset < pcm.length; offset += 4) assert.equal(pcm.readInt16LE(offset), 0);

  stage = 'Studio launch';
  studio = await serveStudio(root, { allowJobs: true });
  const url = new URL(studio.url);
  async function request(action, input) {
    stage = 'Studio ' + action;
    const response = await fetch(url.origin + '/api', { method: 'POST',
      headers: { Origin: url.origin, Authorization: 'Bearer ' + url.hash.slice(1), 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, input }),
    });
    assert.equal(response.status, 200, 'Studio ' + action);
    if (action === 'preview') return { bytes: Buffer.from(await response.arrayBuffer()),
      sourceImage: response.headers.get('X-Riffglass-Source-Image'),
    };
    const reply = await response.json();
    assert.equal(reply.ok, true);
    return reply.data;
  }
  const checked = await request('inspect', { target: 'SequenceCut' });
  const layer = checked.segments[1];
  assert.deepEqual([layer.kind, layer.firstSourceImage, layer.sourceRate, layer.sourceFrames, layer.sourceStart, layer.speed],
    ['imageSequence', 1001, '30000/1001', 12, '1001/15000', '2']);
  const still = await request('preview', { target: 'SequenceCut', frame: 17, width: 128, height: 72 });
  assert.equal(hash(still.bytes), expected.get(17));
  assert.equal(still.sourceImage, '1007');
  const started = await request('job_start', { kind: 'render', target: 'SequenceCut', size: '128x72' });
  const until = Date.now() + 20_000;
  let job;
  do {
    job = await request('job_status', { id: started.id });
    if (['succeeded', 'failed', 'cancelled'].includes(job.status)) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  } while (Date.now() < until);
  assert.equal(job.status, 'succeeded', JSON.stringify(job));
  const wide = job.result;
  assert.deepEqual(readFileSync(join(root, wide.audio)).subarray(44), pcm);
  const portraitPlan = project.plan(project.target('PortraitCut'));
  const overlay = core.timeline(portraitPlan.value).sample(core.zero);
  assert.equal(overlay.layers[0].scene.sourceImage, 1002);
  assert.deepEqual([...overlay.layers[0].scene.picture.pixels.subarray(0, 4)], colors[1]);
  stage = 'portrait render and delivery probes';
  const portrait = run('render', 'PortraitCut', '--portrait', '--size', '72x128');
  for (const [delivery, width, height, frames] of [[wide, 128, 72, 19], [portrait, 72, 128, 15]]) {
    const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-of', 'json',
      join(root, delivery.output)]));
    assert.deepEqual([streams[0].codec_name, streams[0].width, streams[0].height, Number(streams[0].nb_read_frames)], ['h264', width, height, frames]);
    assert.equal(streams[0].r_frame_rate, '30000/1001');
    assert.deepEqual([streams[1].codec_name, streams[1].sample_rate, streams[1].channels], ['aac', '48000', 2]);
  }

  const verifyPlayer = process.env.RIFFGLASS_MEDIA_STUDIO_BROWSER === '1';
  if (process.env.RIFFGLASS_CHROME || verifyPlayer) {
    stage = 'Chrome launch';
    const { chromium } = await import('playwright');
    const engine = process.env.RIFFGLASS_CHROME ? { executablePath: process.env.RIFFGLASS_CHROME } : { channel: 'chrome' };
    // Playwright's launch default (three minutes) exceeds this entire test.
    const browser = await chromium.launch({ ...engine, headless: true, timeout: 30_000 });
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
      stage = 'Studio browser preview';
      page.setDefaultTimeout(playerTimeout);
      await page.goto(studio.url);
      await page.getByAltText('SequenceCut, frame 0').waitFor();
      await page.locator('#track').getByRole('button', { name: 'Image sequence' }).click();
      const preview = page.getByAltText('SequenceCut, frame 15');
      await preview.waitFor();
      stage = 'SequenceCut frame 15 decode';
      const source = await page.waitForFunction(async image => {
        await image.decode();
        return [image.naturalWidth, image.naturalHeight, document.querySelector('#preview-time').textContent,
          document.querySelector('#monitor-mode').textContent];
      }, await preview.elementHandle());
      assert.deepEqual(await source.jsonValue(), [768, 432, '00:00.501', 'Image sequence · #1003']);
      if (verifyPlayer) {
        for (const [delivery, width, height] of [[wide, 128, 72], [portrait, 72, 128]]) {
          stage = 'Chrome delivery ' + delivery.output;
          await page.goto(pathToFileURL(join(root, delivery.output)).href, { waitUntil: 'domcontentloaded' });
          const dimensions = await page.locator('video').evaluate(playCut, { name: delivery.output, timeout: playerTimeout });
          assert.deepEqual(dimensions, [width, height]);
          await page.waitForLoadState('load');
        }
        t.diagnostic(`Both MP4 deliveries played in Chrome ${browser.version()}.`);
      }
      stage = 'Chrome shutdown';
    } finally {
      await browser.close();
    }
  }
});
