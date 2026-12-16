import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { mixWav } from '../../../src/artifacts.mjs';
import { core, loadProject } from '../../../src/project.mjs';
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
