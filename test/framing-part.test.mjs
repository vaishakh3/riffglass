import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { framingText } from '../src/framing.mjs';
import { initializeProject } from '../src/templates.mjs';
import { voice } from './fixtures/expressions.mjs';

const source = `
const o = point3(0m, 0m, 0m)
const eye = point3(0m, 0m, 5m)
const wide = orthographic(eye, o, 4m)
const close = orthographic(eye, o, 2m)
const stroke = box(0.32m, 0.4m, 0.04m)
const word = merge([stroke.at(-0.34m, 1m, 0m), stroke.at(0.34m, 1m, 0m)])
    .namedPart("letters").namespaceParts("face")
const pole = box(0.1m, 3.6m, 0.1m).at(0m, -0.7m, -0.1m).namedPart("pole")
const sign = merge([pole, word])
const shade = box(1.5m, 0.6m, 0.04m).at(0m, 1m, 0.4m).namedPart("shade")
const post = object3d("post", sign, o)
const hidden = object3d("post", merge([sign, shade]), o)
const other = object3d("other", word, point3(0m, 0m, 1m))
const plain = object3d("post", pole, o)
video Stop {
    sequence [
        sceneShot(scene3d([post], wide), 2s).moveView(wide, close, "linear").shot("push"),
        sceneShot(scene3d([hidden], wide), 500ms),
        sceneShot(scene3d([post, other], wide), 500ms),
        sceneShot(scene3d([plain], wide), 500ms),
        sceneShot(scene3d([other], wide), 500ms),
        card("End", "Here", 500ms)
    ]
}
const dot = box(0.04m, 0.04m, 0.04m).namedPart("dot")
video Small { sequence [
    sceneShot(scene3d([object3d("mark", dot, o)], wide), 500ms),
    sceneShot(scene3d([object3d("mark", dot, point3(0m, 0.05m, 0m))], wide), 500ms)
] }
const puppet = ${voice}.namedPart("mouth")
const actor = object3d("actor", puppet, o, pitch = 17deg).playing("call")
video Talk { sequence [sceneShot(scene3d([actor], wide.rolled(12deg)), 1s)] }
export Stop to "stop.mp4" at 12fps
export Small to "small.mp4" at 12fps
export Talk to "talk.mp4" at 12fps
export SignModel to "model.glb"
const SignModel = sign
`;
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'riffglass-part-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  initializeProject(dir, 'asset');
  writeFileSync(join(dir, 'main.rg'), source);
  return openProject(dir);
}
const focus = { subject: 'post', part: 'face/letters', size: '240x240' };

test('both strokes of the word fit until the last four frames of a push, despite a cropped pole', t => {
  const film = setup(t).film('Stop');
  const wide = film.framing({ shot: 'push', subject: 'post', size: focus.size, margin: 0 });
  assert.equal(wide.flagged, 24);
  assert.deepEqual(wide.samples[0].subject.extent.outside, ['bottom']);
  const checked = film.framing({ ...focus, shot: 'push' });
  assert.equal(checked.margin, 0);
  assert.equal(checked.part, focus.part);
  assert.equal(checked.flagged, 4);
  assert.deepEqual(checked.samples[0].subject.extent.rect, [0.375, 0.2, 0.625, 0.3]);
  assert.ok(checked.samples.every(s => s.subject.visibility === 1));
  assert.deepEqual(checked.samples[20].subject.extent.outside, ['top']);
  assert.match(framingText(checked), /post\/face\/letters.*\nframes 20–23 · push · margin · top/);
  assert.equal(film.framing({ ...focus, range: [0, 20] }).flagged, 0);
  assert.equal(film.framing({ ...focus, frame: 19, margin: 0.01 }).flagged, 1);
});

test('a sibling or another object with the same key can block a part, independent of presence', t => {
  const p = setup(t);
  const framed = p.film('Stop').framing({ ...focus, range: [24, 54], stride: 6 });
  const { report } = p.inspect('Stop', { ...focus, frames: [24, 30, 36, 42, 48] });
  assert.equal(report.part, focus.part);
  assert.deepEqual(framed.samples.map(s => s.flags), [['blocked'], ['blocked'], ['missing-part'], ['missing'], ['no-camera']]);
  for (const [i, row] of framed.samples.entries()) {
    assert.deepEqual(report.tiles[i].flags, row.flags);
    assert.deepEqual(report.tiles[i].subject, row.subject);
  }
  const [sibling, foreign, stripped] = framed.samples;
  assert.equal(sibling.subject.visibility, 0);
  assert.deepEqual(sibling.subject.blockers, [{ object: 'post', part: 'shade', count: sibling.subject.potential }]);
  assert.deepEqual(foreign.subject.blockers, [{ object: 'other', part: focus.part, count: foreign.subject.potential }]);
  assert.match(framingText(framed), /behind post\/shade/);
  assert.equal(stripped.subject, undefined);
  assert.ok(report.tiles[2].pose);
  assert.equal(report.tiles[3].pose, undefined);
});

test('sparse or absent silhouette samples leave visibility unknown while retaining geometric bounds', t => {
  const film = setup(t).film('Small');
  const options = { subject: 'mark', stride: 6, size: '1920x1080' };
  const [center, gap] = film.framing({ ...options, part: 'dot' }).samples;
  assert.deepEqual(center.flags, ['sparse']);
  assert.equal(center.subject.visible, 1);
  assert.equal(center.subject.visibility, null);
  assert.deepEqual(gap.flags, ['unsampled']);
  assert.equal(gap.subject.potential, 0);
  assert.equal(gap.subject.visibility, null);
  assert.deepEqual(gap.subject.extent.outside, []);
  const [whole] = film.framing(options).samples;
  assert.equal(whole.subject.visibility, 1);
  assert.equal(whole.subject.extent, undefined);
  assert.deepEqual(whole.flags, []);
});

test('part projection follows the same shape, skin and pose as a single-part subject', t => {
  const film = setup(t).film('Talk');
  const options = { subject: 'actor', margin: 0, stride: 3, portrait: true };
  const whole = film.framing(options);
  const part = film.framing({ ...options, part: 'mouth' });
  assert.notDeepEqual(whole.samples[0].subject.extent.rect, whole.samples[2].subject.extent.rect);
  assert.deepEqual(part.samples, whole.samples);
});

test('part selection needs a film subject and an exact named key', t => {
  const p = setup(t);
  const film = p.film('Stop');
  for (const options of [{ part: 'pole' }, ...['', '/', 'face//letters', 'face/*', 'a'.repeat(129), null, 1]
    .map(part => ({ subject: 'post', part }))]) {
    assert.throws(() => film.framing(options), { code: 'RG405' });
    assert.throws(() => p.inspect('Stop', options), { code: 'RG405' });
  }
  assert.throws(() => p.inspect('SignModel', focus), { code: 'RG405' });
  for (const part of ['letters', 'face', 'face/Letters']) {
    assert.deepEqual(film.framing({ ...focus, frame: 0, part }).samples[0].flags, ['missing-part']);
  }
});
