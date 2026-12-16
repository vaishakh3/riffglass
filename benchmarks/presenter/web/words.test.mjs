import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { mixWav } from '../../../src/artifacts.mjs';
import { core, loadProject } from '../../../src/project.mjs';
import { pack } from './pack.mjs';
import { deserialize } from './stream.mjs';
import { editor, prepare, verify } from './words.mjs';
import { example } from './words/example.mjs';
import { wordModel } from './words/model.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'word edit '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const project = join(dir, 'project');
  example(project);
  const file = name => join(project, name);
  const data = prepare(project);
  return { project, file, ...data, model: wordModel(data.seed) };
}

test('per-occurrence accents and split captions survive the compiler and all 120 SDK samples', t => {
  const { project, seed, file, model, pcm } = fixture(t);
  const plan = model.initial();
  assert.equal(model.edit(plan).source, seed.source);
  assert.deepEqual(model.reopen(seed.source), plan);
  assert.deepEqual(plan.cuts, [false, true, false]);
  plan.captions = true;
  plan.cuts[2] = true;
  plan.accents[2] = [35, -30];
  const out = model.edit(plan);
  assert.deepEqual(model.reopen(out.source), plan);
  assert.equal(verify(seed, out.source).captions, 3);
  const { left, peak, right } = model.envelope(2, -30);
  assert.ok(model.sample(out.track, peak) > model.sample(seed.keys, peak));
  assert.equal(model.sample(out.track, 670), model.sample(seed.keys, 670));
  assert.ok(out.source.includes('.withShapeClip("read", "brow", gesture)'));
  writeFileSync(file('main.rg'), out.source);
  const loaded = loadProject(project);
  const film = loaded.plan(loaded.target('Practice'));
  const timeline = core.timeline(film.value);
  assert.deepEqual(timeline.subtitles.map(c => [core.asNumber(c.start), core.asNumber(c.end), c.text, c.burn]),
    [[.5, 1.35, 'One two.', false], [2, 2.35, 'One', false], [2.45, 2.8, 'more?', false]]);
  assert.ok(mixWav(timeline, 48000).subarray(44).equals(pcm), 'Changed the voice');
  for (let frame = 0; frame < 120; frame++) {
    const ms = 1000 * frame / 24;
    const expected = model.sample(out.track, ms);
    if (ms < left || ms > right) assert.ok(Math.abs(model.sample(seed.keys, ms) - expected) < 1e-7);
    const scene = timeline.sample(core.frameTime(frame, film.fps));
    assert.equal(scene.objects.length, 2);
    for (const object of scene.objects) {
      const [[name, amount]] = object.morph.amounts;
      assert.equal(name, 'brow');
      assert.ok(Math.abs(amount - expected) < 1e-7, object.id + ' at frame ' + frame);
    }
  }
});

test('bounded overlapping accents, original source bytes and edited-file validation', t => {
  const { project, file, seed } = fixture(t);
  const text = ('// Source comment with emoji 🎚 and </script><script>test()\n' + seed.source).replaceAll('\n', '\r\n');
  writeFileSync(file('main.rg'), text);
  const data = prepare(project), model = wordModel(data.seed), plan = model.initial();
  plan.accents = [[50, 120], [50, -120], [-50, 120], [-50, -120]];
  const out = model.edit(plan);
  assert.ok(out.source.startsWith(text.slice(0, data.seed.brow[0])));
  assert.ok(out.source.includes(text.slice(data.seed.brow[1])));
  assert.doesNotMatch(out.source, /(^|[^\r])\n/);
  assert.ok(out.track.every(([at, x], i) => x >= 0 && x <= 1 && (!i || at > out.track[i - 1][0])));
  assert.deepEqual(model.reopen(out.source), plan);
  assert.equal(verify(data.seed, out.source).captions, 0);
  assert.throws(() => verify(seed, out.source), /same line/);
  assert.throws(() => model.reopen(out.source.replace('24fps', '25fps')), /same line/);
  assert.throws(() => model.reopen(out.source.replace('shapeKey(0ms', 'shapeKey(10ms')), /same line/);
  assert.throws(() => model.reopen(out.source + ' '), /same line/);
  for (const bad of [[1, 0], [100, 0], [0, 10], [30, 125], [null, 0]]) {
    plan.accents[0] = bad;
    assert.throws(() => model.edit(plan), /same line/);
  }
  const html = editor(data);
  assert.doesNotMatch(html, /<\/script><script>test|<script src=/);
  for (const tag of ['style', 'script']) {
    const code = html.split('<' + tag + '>')[1].split('</' + tag + '>')[0];
    const digest = createHash('sha256').update(code).digest('base64');
    assert.ok(html.includes(tag + "-src 'sha256-" + digest + "'"));
  }
});

test('reject stale words, voice and unsupported curves before publishing an edit', t => {
  const { project, seed, file } = fixture(t);
  const speech = JSON.parse(readFileSync(file('speech.json')));
  const bad = (change, message) => {
    const copy = structuredClone(speech);
    change(copy);
    writeFileSync(file('speech.json'), JSON.stringify(copy));
    assert.throws(() => prepare(project), message);
  };
  bad(s => { s.words[1].startSample = 24000; }, /boundaries/);
  bad(s => { s.words[1].word = 'to'; }, /transcript/);
  bad(s => { s.words[2].start = 3; }, /boundaries/);
  bad(s => { s.words[3].endSample = 240001; }, /boundaries/);
  bad(s => { s.sha256 = '0'.repeat(64); }, /narration/);
  writeFileSync(file('speech.json'), JSON.stringify(speech));
  for (const [change, message] of [
    [s => s.replace('900ms', '0ms'), /increasing/],
    [s => s.replace('900ms', '0.9001s'), /milliseconds/],
    [s => s.replace('"brow", gesture)', '"another", gesture)'), /shared/],
    [s => s.replace('gesture)', 'gesture, "smooth")'), /linear/],
    [s => s.replace('at = 0s', 'at = 1s'), /zero/],
    [s => s.replace('24fps', '25fps'), /24 fps/],
    [s => s.replace('0.35', '1.1'), /weights/],
  ]) {
    writeFileSync(file('main.rg'), change(seed.source));
    assert.throws(() => prepare(project), message);
  }
});

for (const handheld of [false, true]) test('a caption edit packs with ' + (handheld ? 'phone views' : 'a fixed view'), t => {
  const { project, file, seed } = fixture(t);
  // Give the two calibration boxes the presenter's target name, explicit
  // normals for the GPU stream and a lit stage. No model files or rendering.
  const views = '[viewKey(0ms, lens, "linear"), viewKey(5s, perspective(point3(0.03m, 0m, 4m), point3(0m, 0m, 0m), 28deg), "linear")]';
  let source = seed.source.replaceAll('Practice', 'Mira')
    .replace('const leftBlock', '    .morphNormals()\nconst leftBlock')
    .replace('"#345461")', '"#345461").lit(point3(0m, 4m, 3m))');
  if (handheld) {
    source = source.replace('video Mira', 'const phoneViews = ' + views + '\nvideo Mira')
      .replace('.narrate(', '.withViews(phoneViews, "curved").narrate(');
    const { sha256 } = JSON.parse(readFileSync(file('speech.json')));
    writeFileSync(file('performance.json'), JSON.stringify({ frames: 120, fps: 24, audio: sha256, handheld: { views: 2 } }));
  }
  writeFileSync(file('main.rg'), source);
  const data = prepare(project), model = wordModel(data.seed), plan = model.initial();
  plan.accents[2] = [35, -30];
  plan.cuts[2] = true;
  const build = name => {
    const directory = join(project, '..', name);
    const { source } = model.edit(plan);
    assert.deepEqual(model.reopen(source), plan);
    assert.equal(verify(data.seed, source).captions, plan.captions ? 3 : 0);
    writeFileSync(file('main.rg'), source);
    pack(project, directory);
    const config = JSON.parse(readFileSync(join(directory, 'config.json')));
    const bytes = readFileSync(join(directory, 'take.bin'));
    return { source, config, bytes };
  };
  const plain = build('plain');
  assert.ok(!Object.hasOwn(plain.config, 'captions'));
  plan.captions = true;
  const edited = build('edited');
  assert.notEqual(edited.config.fingerprint, plain.config.fingerprint);
  assert.deepEqual(edited.bytes, plain.bytes);
  const take = deserialize(Uint8Array.from(gunzipSync(edited.bytes)).buffer);
  assert.equal(take.format, handheld ? 'mira.web/2' : 'mira.web/1');
  if (handheld) assert.ok(take.views[119].eye[0] > .029);
  assert.deepEqual(edited.config.captions, [
    { start: 500, end: 1350, text: 'One two.' },
    { start: 2000, end: 2350, text: 'One' },
    { start: 2450, end: 2800, text: 'more?' },
  ]);
  if (handheld) return;
  for (const [change, error] of [
    [s => s.replace('subtitleCue(500ms', 'subtitleCue(501ms'), /aligned words/],
    [s => s.replace('One two.', 'Other line.'), /aligned words/],
    [s => s.replace(']))]', ']), burn = true)]'), /non-burned/],
    [s => s.replace('at = 0s', 'at = 1ms'), /original narration/],
  ]) {
    writeFileSync(file('main.rg'), change(edited.source));
    const destination = join(project, '..', 'rejected');
    assert.throws(() => pack(project, destination), error);
    assert.ok(!existsSync(destination));
  }
});

test('an editor can start from a verified captioned reading and retain the original seed', t => {
  const { seed, model, pcm } = fixture(t);
  const plan = { ...model.initial(), captions: true };
  const html = editor({ seed, pcm }, plan);
  const { start, seed: restored } = JSON.parse(html.split('id="data">')[1].split('</script>')[0]);
  assert.deepEqual(start, plan);
  assert.equal(restored.source, seed.source);
  assert.ok(verify(restored, wordModel(restored).edit(start).source).captions > 0);
  assert.throws(() => editor({ seed, pcm }, { ...plan, id: 'stale' }));
});
