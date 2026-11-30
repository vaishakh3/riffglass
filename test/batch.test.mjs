import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { hash, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-batch-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'motion');
  const pcm = Buffer.alloc(4_800 * 4);
  for (let offset = 0; offset < pcm.length; offset += 2) pcm.writeInt16LE(10_000, offset);
  const audio = Buffer.concat([
    Buffer.from(JSON.stringify({
      format: 'riffglass.media/1', kind: 'audio', source: hash(pcm), frames: 0, samples: 4_800, width: 0, height: 0,
    }) + '\n'), pcm,
  ]);
  const media = `media/objects/${hash(audio)}.rgmedia`;
  loadProject(root).write(media, audio);
  const main = `const heading: String = control("CHECKPOINT", label = "Title")
const caption: String = control("READY", label = "Caption")
const inset: String = control("ON", label = "Inset")
const accent: String = control("#ff729f", label = "Color")
input voice: Media = mediaFile("${media}")
input absent: Media = mediaFile("media/objects/0000000000000000000000000000000000000000000000000000000000000000.rgmedia")
video Edition {
    let shot = card(heading, "RIFFGLASS", 210ms).withCaption(caption).narrate(voice, at = 25ms, pan = -1)
    let labelClip = label(inset, 90ms, accent)
    sequence [shot.overlay(labelClip, at = 41ms, x = 0.75, y = 0.1, width = 0.25, height = 0.25)]
}
video Missing { sequence [still(absent, 1s)] }
export Edition to "edition.mp4" at 24fps
export Missing to "missing.mp4" at 24fps
`;
  const high = { duration: '21/100', frames: 6, audioSamples: 10080, firstMediaSample: 1200 };
  const spec = { format: 'riffglass.batch/1', id: 'checkpoint', variants: [
    { id: 'landscape', target: 'Edition', size: '128x72',
      expect: { ...high, dimensions: [128, 72], captions: ['READY'] } },
    { id: 'portrait', target: 'Edition', portrait: true, size: '72x128', spatial: 2, temporal: 2, shutter: 90,
      controls: { 'main.rg#caption': 'LISTO', 'main.rg#heading': 'CONTROL', 'main.rg#accent': '#7aff99' },
      expect: { ...high, dimensions: [72, 128], captions: ['LISTO'] } },
    { id: 'missing', target: 'Missing' },
    { id: 'overflow', target: 'Edition', size: '72x128',
      controls: { 'main.rg#inset': 'THIS OVERFLOWS THE NARROW OVERLAY', 'main.rg#caption': '文字' } },
    { id: 'wrong-expectations', target: 'Edition', size: '128x72',
      expect: { duration: '1/5', frames: 5, audioSamples: 9000, firstMediaSample: 0, dimensions: [72, 128], captions: ['HELLO'] } },
  ] };
  writeFileSync(join(root, 'main.rg'), main);
  writeFileSync(join(root, 'variants.json'), JSON.stringify(spec));
  function run(source, flags = [], input) {
    const child = spawnSync(process.execPath, [cli, 'render-batch', source, '--project', root, '--json', ...flags],
      { encoding: 'utf8', input });
    assert.ifError(child.error);
    return { code: child.status, report: child.stdout ? JSON.parse(child.stdout) : undefined,
      diagnostic: child.stderr ? JSON.parse(child.stderr) : undefined };
  }
  return { root, main, spec, run };
}

test('preflights typed variants, nested glyph bounds, missing pins and exact audio placement without writes', t => {
  const { root, main, spec, run } = fixture(t);
  const { code, report } = run('variants.json', ['--check']);
  assert.equal(code, 1);
  assert.equal(report.status, 'partial');
  const [wide, tall, missing, overflow, wrong] = report.variants;
  assert.deepEqual(report.variants.map(variant => variant.status), ['ready', 'ready', 'invalid', 'invalid', 'invalid']);
  assert.equal(wide.actual.pictureDuration, '1/4');
  assert.equal(wide.actual.pictureTail, '1/25');
  assert.deepEqual(tall.actual.captions, ['LISTO']);
  assert.deepEqual(tall.actual.quality, { spatial: 2, temporal: 2, shutterDegrees: 90, rasterSize: [144, 256] });
  assert.deepEqual(tall.actual.work, { frames: 6, subframes: 12, rasterPixels: 442_368, rgbaBytes: 221_184 });
  assert.equal(missing.diagnostics[0].code, 'RG402');
  assert.match(overflow.diagnostics.map(issue => issue.message).join('\n'), /label.*does not fit in 18x32/);
  assert.match(overflow.diagnostics.map(issue => issue.message).join('\n'), /caption.*unsupported glyphs/);
  assert.equal(wrong.issues, 6);
  assert.ok(!existsSync(join(root, 'build')));
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), main);
  assert.equal(run('../variants.json', ['--check']).diagnostic.code, 'RG401');
  assert.equal(run('-', ['--check'], JSON.stringify({ ...spec, variants: [spec.variants[0], spec.variants[0]] })).diagnostic.code, 'RG436');
  assert.equal(run('-', ['--check'], JSON.stringify({ ...spec, variants: [{ ...spec.variants[0], id: '../escape' }] })).diagnostic.code, 'RG436');
});

test('delivers and independently decodes valid editions while retaining failures and reusing unchanged deliveries', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, t => {
  const { root, main, spec, run } = fixture(t);
  const { code, report } = run('variants.json');
  assert.equal(code, 1);
  assert.equal(report.status, 'partial');
  assert.deepEqual(report.variants.map(variant => variant.status), ['succeeded', 'succeeded', 'invalid', 'invalid', 'invalid']);
  assert.notEqual(report.variants[0].delivery.output, report.variants[1].delivery.output);
  for (const variant of report.variants.slice(0, 2)) {
    const { actual, delivery } = variant;
    const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams',
      '-of', 'json', join(root, delivery.output)]));
    const [picture, audio] = streams;
    assert.deepEqual([picture.codec_name, picture.width, picture.height, Number(picture.nb_read_frames), Number(picture.duration)],
      ['h264', actual.width, actual.height, 6, 0.25]);
    assert.deepEqual([audio.codec_name, audio.sample_rate, audio.channels, Number(audio.start_time), Number(audio.duration)],
      ['aac', '48000', 2, 0, 0.21]);
    const wav = readFileSync(join(root, delivery.audio));
    assert.equal(wav.readUInt32LE(40), 10080 * 4);
    assert.ok(wav.subarray(44, 44 + 1200 * 4).every(value => value === 0));
    assert.equal(wav.readInt16LE(44 + 1200 * 4), 10_000);
    assert.equal(wav.readInt16LE(46 + 1200 * 4), 0);
    const manifest = JSON.parse(readFileSync(join(root, delivery.manifest)));
    assert.equal(manifest.fingerprint, variant.fingerprint);
    assert.deepEqual(manifest.profile.quality, actual.quality);
  }
  const changed = structuredClone(spec);
  changed.variants[1].controls['main.rg#caption'] = 'SALIDA';
  changed.variants[1].expect.captions = ['SALIDA'];
  const second = run('-', [], JSON.stringify(changed)).report;
  assert.equal(second.variants[0].delivery.output, report.variants[0].delivery.output);
  assert.equal(second.variants[0].delivery.reusedDelivery, true);
  assert.notEqual(second.variants[1].delivery.output, report.variants[1].delivery.output);
  assert.notEqual(second.report, report.report);
  assert.deepEqual(JSON.parse(readFileSync(join(root, report.report))), report);
  assert.deepEqual(JSON.parse(readFileSync(join(root, second.specSnapshot))), changed);
  assert.equal(readFileSync(join(root, 'main.rg'), 'utf8'), main);
});
