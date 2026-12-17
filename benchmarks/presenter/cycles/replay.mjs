// Compare every stored GLB channel against Three.js and replay displayed poses.
// Keep this independent of SDK geometry evaluation in portable.mjs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import validator from 'gltf-validator';

export async function replay({ file, scene, parser, clip, mixer, action, report, alignment, meshes }) {
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  assert.equal(hash(alignment), report.alignmentSha256, 'Changed speech alignment');
  const speech = JSON.parse(alignment);
  const { issues } = await validator.validateBytes(new Uint8Array(file.data), { maxIssues: 100 });
  assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages.slice(0, 4)));
  const { frames, fps } = report;
  assert.deepEqual([frames, fps, speech.sampleRate, speech.samples], [120, 24, 48000, 240000]);
  const { json, accessor } = file;
  const animation = json.animations[0];
  assert.ok(json.scenes[0].extras.riffglass.animation.motionKeys, 'Capture with motionKeys enabled');
  const input = animation.samplers[0].input, clock = accessor(input);
  assert.equal(clock[0], 0);
  assert.equal(clock.at(-1), clip.duration);
  assert.ok(clock.every((t, i) => !i || t > clock[i - 1]));
  const nodes = new Map(), tracks = [];
  scene.traverse(node => {
    const index = parser.associations.get(node)?.nodes;
    if (index !== undefined) nodes.set(index, node);
  });
  for (const { sampler, target } of animation.channels) {
    const s = animation.samplers[sampler], node = nodes.get(target.node);
    assert.equal(s.input, input);
    assert.equal(s.interpolation, 'LINEAR');
    const values = accessor(s.output), width = values.length / clock.length;
    const bind = read => {
      assert.equal(read().length, width);
      tracks.push({ read, values, width, path: target.path });
    };
    if (target.path === 'weights') node.traverse(part => {
      if (part.isMesh) bind(() => part.morphTargetInfluences);
    });
    else if (target.path === 'rotation') bind(() => node.quaternion.toArray());
    else if (target.path === 'translation') bind(() => node.position.toArray());
    else assert.fail(target.path);
  }
  assert.equal(tracks.length, clip.tracks.length);
  const pose = () => tracks.flatMap(t => Array.from(t.read()));
  const errors = { stored: {}, displayed: {}, hold: {} };
  function check(group, index, seconds = undefined) {
    assert.ok(index >= 0);
    if (seconds !== undefined) mixer.setTime(seconds);
    for (const { read, values, width, path } of tracks) {
      const actual = read();
      for (let i = 0; i < width; ++i) {
        const d = Math.abs(actual[i] - values[index * width + i]);
        assert.ok(d < .00002, path + ' error at ' + seconds + ' s');
        group[path] = Math.max(group[path] ?? 0, d);
      }
    }
  }
  action.clampWhenFinished = true;
  for (let i = 0; i < clock.length - 1; i++) check(errors.stored, i, clock[i]);
  const face = meshes.get('face/Face');
  const weight = key => face.morphTargetInfluences[face.morphTargetDictionary[key]];
  const displayed = Array.from({ length: frames }, (_, i) => {
    check(errors.displayed, clock.indexOf(Math.fround(i / fps)), i / fps);
    if (report.closedLipFrames.includes(i)) assert.ok(weight('seal') > .99998);
    if (report.fullBlinkFrames.includes(i)) assert.ok(weight('blink') > .99998);
    return pose();
  });
  const edges = new Set(speech.phones.filter(p => ['b', 'm', 'p'].includes(p.phone))
    .flatMap(p => [p.startSample, p.endSample]));
  let maxSealError = 0;
  for (const sample of edges) {
    mixer.setTime(sample / speech.sampleRate);
    maxSealError = Math.max(maxSealError, Math.abs(weight('seal') - 1));
  }
  assert.ok(maxSealError < .00001);
  const order = displayed.map((_, i) => (53 * i + 17) % frames)
    .concat(displayed.map((_, i) => frames - i - 1), [0, frames - 1, 0]);
  for (const i of order) {
    mixer.setTime(i / fps);
    assert.deepEqual(pose(), displayed[i]);
  }
  check(errors.hold, clock.length - 2, clip.duration - .000001);
  check(errors.hold, clock.length - 2, clip.duration);
  // A second seek to the end would reset Three’s now-paused action.
  check(errors.stored, clock.length - 1);
  action.reset().play();
  mixer.setTime(0);
  assert.deepEqual(pose(), displayed[0]);
  return { actor: report.identity?.id, identity: report.identity?.sha256, line: speech.line,
    models: Object.fromEntries(Object.entries(report.models).map(([k, v]) => [k, v.sha256])),
    glb: hash(new Uint8Array(file.data)), validator: validator.version(), errors: issues.numErrors,
    warnings: issues.numWarnings, infos: issues.numInfos, notices: [...new Set(issues.messages.map(m => m.code))],
    tracks: tracks.length, stored: clock.length, displayed: frames, repeated: order.length, maxErrors: errors,
    edges: edges.size, maxSealError, blinks: report.fullBlinkFrames.length, seals: report.closedLipFrames.length };
}
