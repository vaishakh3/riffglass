import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { graphics } from '../src/artifacts.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { core, loadProject } from '../src/project.mjs';
import { encodeSubtitleSidecars, parseSubtitleSource } from '../src/subtitles.mjs';
import { initializeProject } from '../src/templates.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const firstText = 'Écoute & répète\nالمسار 23';
const secondText = '2 < 4';
const original = `WEBVTT\n\nNOTE preserved as plain cues only\n\nfirst\n00:00.250 --> 00:00.900\nÉcoute &amp; répète\nالمسار 23\n\n00:01.000 --> 00:01.500\n2 &lt; 4\n`;

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-subtitles-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'motion');
  function run(...args) {
    return JSON.parse(execFileSync(process.execPath, [cli, ...args, '--project', root, '--json']));
  }
  writeFileSync(join(root, 'original.vtt'), original);
  const pinned = run('ingest-subtitles', 'original.vtt');
  rmSync(join(root, 'original.vtt'));
  writeFileSync(join(root, 'main.rg'), `input captions: SubtitleTrack = subtitleFile("${pinned.output}")
video Localized {
    let picture = card("RIFF", "LOCALIZED", 2s).withTypography(typography(align = "start"))
    let timed = picture.withSubtitles(captions, at = -100ms, burn = true)
    sequence [card("RIFF", "CUT", 125ms), timed.trim(200ms, 1400ms).retime(3, 2)]
}
export Localized to "film/localized.mp4" at 24fps
`);
  return { root, run, pinned };
}

const read = (text, format = 'vtt') => parseSubtitleSource(Buffer.from(text), format, 'test.' + format, core);
const view = cue => ({ start: core.show(cue.start), end: core.show(cue.end), text: cue.text });

test('normalizes multiline UTF-8 cue files, escapes plain text, and rejects ambiguous interchange', () => {
  const expected = [{ start: 250, end: 900, text: firstText }, { start: 1000, end: 1500, text: secondText }];
  assert.deepEqual(read('\uFEFF' + original.replaceAll('\n', '\r\n')).cues, expected);
  const { vtt, srt } = encodeSubtitleSidecars(expected.map(({ start, end, text }) =>
    core.subtitleCue(core.tickTime(start, 1000), core.tickTime(end, 1000), text)));
  assert.deepEqual(read(vtt).cues, expected);
  assert.deepEqual(read(srt, 'srt').cues, expected);
  assert.throws(() => read(original.replace('00:01.000', '00:00.600')), { code: 'RG439', message: /overlap/ });
  assert.throws(() => read(original.replace('00:00.900', '00:00.900 align:start')), { code: 'RG439', message: /positioning/ });
  assert.throws(() => read(original.replace('Écoute', '<i>Écoute</i>')), { code: 'RG439', message: /plain text/ });
  assert.throws(() => parseSubtitleSource(Buffer.from([0xff]), 'vtt', 'bad.vtt', core), { code: 'RG439', message: /UTF-8/ });
  assert.throws(() => encodeSubtitleSidecars([core.subtitleCue(core.zero, core.fraction(1n, 4000n), 'TINY')]),
    { code: 'RG439', message: /millisecond/ });
});

test('retimes, offsets and clips pinned cues on the exact picture clock through the CLI', t => {
  const { root, run, pinned } = fixture(t);
  const project = loadProject(root);
  const item = project.target('Localized');
  const plan = project.plan(item);
  const timeline = core.timeline(plan.value);
  const expected = [{ start: '1/8', end: '21/40', text: firstText }, { start: '71/120', end: '37/40', text: secondText }];
  assert.deepEqual(plan.inputs, { [pinned.output]: pinned.sha256 });
  assert.deepEqual(timeline.subtitles.map(view), expected);
  assert.equal(timeline.subtitleAt(core.zero), undefined);
  assert.equal(timeline.subtitleAt(core.fraction(21n, 40n)), undefined);
  const picture = timeline.sample(core.fraction(1n, 8n));
  assert.equal(picture.timedSubtitle.text, firstText);
  const style = picture.timedSubtitle.typography;
  const single = graphics.shapedCaption('Écoute & répète', style, 320, 180);
  const multiline = graphics.shapedCaption(firstText, style, 320, 180);
  assert.ok(multiline.tile.height >= single.tile.height * 1.5);
  const report = run('render', 'Localized', '--frame', '3', '--size', '320x180');
  const preview = projectService(root).frame('Localized', 3, 320, 180);
  assert.deepEqual(preview.meta.subtitle, { ...expected[0], burn: true });
  assert.deepEqual(preview.bytes, readFileSync(join(root, report.output)));
  const batch = run('export-subtitles', 'Localized');
  assert.equal(batch.cues, 2);
  assert.equal(run('export-subtitles', 'Localized').reusedDelivery, true);
  for (const format of ['vtt', 'srt']) {
    assert.deepEqual(read(readFileSync(join(root, batch.subtitles[format])), format).cues, [
      { start: 125, end: 525, text: firstText }, { start: 592, end: 925, text: secondText },
    ]);
  }
  appendFileSync(join(root, pinned.output), 'changed');
  assert.throws(() => loadProject(root).plan(item), { code: 'RG439', message: /pinned digest/ });
});

test('composes one subtitle track across visible insets and rejects competing cues', t => {
  const { root } = fixture(t);
  appendFileSync(join(root, 'main.rg'), `
video Insets {
    let base = card("SIGNAL", "BASE", 2s)
    let track = subtitles([subtitleCue(0s, 500ms, "INSET")])
    let inset = card("SIGNAL", "INSET", 500ms).withSubtitles(track)
    sequence [base.overlay(inset, at = 1s).overlay(inset, at = 250ms, opacity = 0, sound = true)]
}
video Conflict {
    let track = subtitles([subtitleCue(0s, 1s, "SIGNAL")])
    let base = card("SIGNAL", "BASE", 2s).withSubtitles(track)
    let inset = card("SIGNAL", "INSET", 1s).withSubtitles(track)
    sequence [base.overlay(inset, at = 500ms)]
}
export Insets to "film/insets.mp4" at 24fps
export Conflict to "film/conflict.mp4" at 24fps
`);
  const project = loadProject(root);
  assert.deepEqual(core.timeline(project.plan(project.target('Insets')).value).subtitles.map(view),
    [{ start: '1', end: '3/2', text: 'INSET' }]);
  assert.throws(() => core.timeline(project.plan(project.target('Conflict')).value), { code: 'RG439', message: /overlap/ });
});

test('delivers and repairs verified sidecars with the film and independently reads their timing', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1',
  timeout: 45_000,
}, async t => {
  const { root, run } = fixture(t);
  const args = ['render', 'Localized', '--size', '320x180'];
  const result = run(...args);
  assert.equal(result.frames, 23);
  const manifest = JSON.parse(readFileSync(join(root, result.manifest)));
  assert.ok(manifest.outputs[result.subtitles.vtt.slice(6)].sha256);
  assert.ok(manifest.outputs[result.subtitles.srt.slice(6)].sha256);
  assert.equal(run(...args).reusedDelivery, true);
  const vtt = readFileSync(join(root, result.subtitles.vtt));
  writeFileSync(join(root, result.subtitles.vtt), 'truncated');
  assert.equal(run(...args).reusedDelivery, false);
  assert.deepEqual(readFileSync(join(root, result.subtitles.vtt)), vtt);
  assert.ok(existsSync(join(root, result.output)));
  for (const path of Object.values(result.subtitles)) {
    const { packets } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_packets', '-select_streams', 's',
      '-show_entries', 'packet=pts_time,duration_time', '-of', 'json', join(root, path)]));
    assert.deepEqual(packets.map(packet => [Number(packet.pts_time), Number(packet.duration_time)]),
      [[0.125, 0.4], [0.592, 0.333]]);
  }
  const movie = readFileSync(join(root, result.output));
  const source = readFileSync(join(root, 'main.rg'), 'utf8').replace('picture.withSubtitles(captions, at = -100ms, burn = true)', 'picture');
  writeFileSync(join(root, 'main.rg'), source);
  writeFileSync(join(root, result.subtitles.srt), 'Locally edited');
  assert.equal(run(...args).subtitles, undefined);
  assert.ok(!existsSync(join(root, result.subtitles.vtt)));
  assert.equal(readFileSync(join(root, result.subtitles.srt), 'utf8'), 'Locally edited');
  if (!process.env.RIFFGLASS_CHROME) return;
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ executablePath: process.env.RIFFGLASS_CHROME, headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(8_000);
  await page.route('http://subtitle-fixture.test/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/film.mp4') {
      const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? '');
      if (!range) return route.fulfill({ body: movie, contentType: 'video/mp4' });
      const start = Number(range[1]);
      const end = range[2] ? Math.min(Number(range[2]), movie.length - 1) : movie.length - 1;
      return route.fulfill({ status: 206, body: movie.subarray(start, end + 1), contentType: 'video/mp4',
        headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${movie.length}` } });
    }
    if (path === '/film.vtt') return route.fulfill({ body: vtt, contentType: 'text/vtt' });
    return route.fulfill({ contentType: 'text/html', body:
      '<video controls preload="auto" src="/film.mp4"><track src="/film.vtt" kind="subtitles" srclang="en" default></video>' });
  });
  await page.goto('http://subtitle-fixture.test/');
  await page.waitForFunction(() => document.querySelector('track').readyState === 2 &&
    document.querySelector('video').readyState >= 1);
  const cues = await page.evaluate(() => Array.from(document.querySelector('track').track.cues, cue =>
    [cue.startTime, cue.endTime, cue.getCueAsHTML().textContent]));
  assert.deepEqual(cues, [[0.125, 0.525, firstText], [0.592, 0.925, secondText]]);
  for (const [time, text] of [[0.2, firstText], [0.55, null], [0.7, secondText]]) {
    await page.locator('video').evaluate((video, time) => { video.currentTime = time; }, time);
    await page.waitForFunction(({ time, text }) => {
      const video = document.querySelector('video');
      const active = document.querySelector('track').track.activeCues[0]?.getCueAsHTML().textContent ?? null;
      return !video.seeking && Math.abs(video.currentTime - time) < 0.01 && active === text;
    }, { time, text });
  }
});
