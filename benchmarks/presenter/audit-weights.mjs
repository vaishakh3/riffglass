// Compare the actual native shape functions with an independent Three.js readback.
// Each GLB is built here from the same editable Mira project.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { AnimationMixer, LoopOnce, REVISION } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import validator from 'gltf-validator';
import { core, loadProject } from '../../src/project.mjs';
import { openProject } from '../../src/api.mjs';
import { pngPixels } from '../../src/png-input.mjs';

const [dir] = process.argv.slice(2);
assert.ok(dir && process.argv.length === 3, 'Usage: node --expose-gc benchmarks/presenter/audit-weights.mjs MIRA_PROJECT');
const film = openProject(resolve(dir)).film('Mira');
assert.equal(film.frames, 120);
assert.equal(film.fps, 24);
const project = loadProject(resolve(dir));
const plan = project.plan(project.target('Mira'));
const timeline = core.timeline(plan.value);
const speech = JSON.parse(readFileSync(resolve(dir, 'speech.json')));
assert.equal(speech.sampleRate, 48000);
assert.equal(speech.samples, 240000);
const hash = data => createHash('sha256').update(data).digest('hex');
const contacts = speech.phones.filter(p => ['b', 'm', 'p'].includes(p.phone))
  .flatMap(p => [p.startSample, p.endSample]);
const lastPicture = 119 * 48000 / 24;
// Include all displayed poses and the final 41 ms after the last displayed
// picture. Non-looping GLBs explicitly hold the last picture to the end.
const search = [...new Set(contacts.concat(Array.from({ length: 5000 }, (_, i) => i * 48),
  Array.from({ length: 120 }, (_, i) => i * 2000)))].sort((a, b) => a-b);
const reference = search.map(sample => {
  const time = core.fraction(BigInt(sample), 48000n);
  const face = timeline.sample(time, { animated: true }).objects.find(node => node.id === 'face');
  const row = Object.fromEntries(face.shaped.amounts);
  if (contacts.includes(sample)) assert.equal(row.seal, 1);
  return row;
});

globalThis.self ??= globalThis;
globalThis.createImageBitmap ??= async blob => {
  const bytes = Buffer.from(await blob.arrayBuffer());
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  const data = pngPixels(bytes, width, height);
  assert.ok(data, 'Invalid embedded PNG');
  return { width, height, data };
};
const frozen = reference[search.indexOf(lastPicture)];

async function compare(motionKeys) {
  const options = { width: 648, height: 1152, subdivisions: 1 };
  if (motionKeys) options.motionKeys = true;
  const data = Uint8Array.from(film.animationGlb(options));
  globalThis.gc?.();
  const { issues } = await validator.validateBytes(data, { maxIssues: 60 });
  assert.equal(issues.numErrors, 0, JSON.stringify(issues.messages.slice(0,4)));
  const { scene, animations: [clip], parser } = await new GLTFLoader().parseAsync(data.buffer, '');
  const summary = parser.json.scenes[0].extras.riffglass.animation;
  assert.equal(summary.motionKeys ?? false, motionKeys);
  const mixer = new AnimationMixer(scene);
  mixer.clipAction(clip).setLoop(LoopOnce, 1).play().clampWhenFinished = true;
  const found = [];
  scene.traverse(m => {
    if (!m.isMesh) return;
    const a = parser.associations.get(m);
    const part = parser.json.meshes[a.meshes].primitives[a.primitives];
    if (part.extras?.riffglassPart === 'Face') found.push(m);
  });
  assert.equal(found.length, 1);
  const keys = Object.keys(found[0].morphTargetDictionary);
  assert.deepEqual([...new Set(reference.flatMap(row => Object.keys(row)))].sort(), keys.sort());
  const mesh = found[0], worst = {}, heldTail = {}, endpoints = [];
  let displayedError = 0, holdError = 0;
  for (let i = 0; i < search.length; i++) {
    const sample = search[i];
    mixer.setTime(sample/48000);
    for (const [key, slot] of Object.entries(mesh.morphTargetDictionary)) {
      const native = reference[i][key] ?? 0;
      const actual = mesh.morphTargetInfluences[slot];
      const error = Math.abs(actual-native);
      assert.ok(Number.isFinite(error));
      if (sample % 2000 === 0) displayedError = Math.max(displayedError, error);
      if (sample > lastPicture) holdError = Math.max(holdError, Math.abs(actual-(frozen[key] ?? 0)));
      const section = sample > lastPicture ? heldTail : worst;
      if (!section[key] || error > section[key].error) section[key] = { sample, native, actual, error };
      if (contacts.includes(sample) && key === 'seal') endpoints.push({ sample, native, actual, error });
    }
  }
  const peak = Math.max(...Object.values(worst).map(row => row.error));
  const peakAfterLastPicture = Math.max(...Object.values(heldTail).map(row => row.error));
  assert.ok(holdError < .00002, 'Unexpected drift during the held end');
  assert.equal(endpoints.length, new Set(contacts).size);
  assert.ok(displayedError < .00002);
  if (motionKeys) {
    assert.ok(peak < .00002, 'Peak weight error ' + peak + ' ' + JSON.stringify(worst));
    assert.ok(endpoints.every(row => row.error < .00001));
  }
  return { sha256: hash(data), bytes: data.length, errors: issues.numErrors, warnings: issues.numWarnings,
    notices: [...new Set(issues.messages.map(m => m.code))], samples: clip.tracks[0].times.length,
    added: summary.addedKeys ?? 0, peak, displayedError, peakAfterLastPicture, holdError, endpoints, worst, heldTail };
}
const displayed = await compare(false);
globalThis.gc?.();
const authored = await compare(true);
console.log(JSON.stringify({ source: hash(readFileSync(resolve(dir,'main.rg'))), three: REVISION,
  speech: speech.sha256, comparedTimes: search.length, lastPicture, sampleRate: 48000, displayed, authored }, null, 2));
