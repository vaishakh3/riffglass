// Run the same render-batch pipeline as the CLI, then decode every delivery.
// The three requests are a recorded edit script, independent of model availability.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createCampaign } from '../docs/examples/solstice-campaign/create.mjs';
import { renderBatch } from '../src/batch.mjs';
import { build } from '../src/jobs.mjs';
import { spliceSource } from '../src/mcp/source-edit.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { hash, json, loadProject } from '../src/project.mjs';
import { verifyFilm } from '../src/verify-film.mjs';
import { controlInput, patchInput } from '../src/workspace-input.mjs';

const target = 'Campaign';
const file = 'brief.rg';
export const requests = [
  { text: 'Call the wide edition VÉTIVER on the bottle and in the title.', key: 'perfume',
    value: 'VÉTIVER', changes: ['label/perfume'] },
  { text: 'Change its lacquer to plum #642955. Preserve the gold stopper and lettering.', key: 'enamel',
    value: '#642955', changes: ['vessel'] },
  { text: 'Replace the sun and flowers with an eclipse and gold beads. Keep the bottle, camera and score.', key: 'dusk',
    value: true, changes: [] },
];

export function measureArguments(home) {
  let tokenizer;
  if (home) {
    const require = createRequire(resolve(home, 'package.json'));
    const path = resolve(home, 'node_modules/js-tiktoken/package.json');
    assert.equal(JSON.parse(readFileSync(path)).version, '1.0.21');
    tokenizer = require('js-tiktoken').getEncoding('o200k_base');
  }
  return args => {
    const text = JSON.stringify(args);
    return { bytes: Buffer.byteLength(text), ...(tokenizer && { tokens: tokenizer.encode(text, [], []).length }) };
  };
}

// Hash the evaluated parts individually. Moving one glyph can reindex an
// entire GLB, so a binary diff of the container would miss stable geometry.
function identity(root) {
  const project = loadProject(root);
  const item = project.target('Flacon');
  const { value } = project.plan(item);
  const parts = Object.fromEntries([...Map.groupBy(value, part => part.key)]
    .map(([key, pieces]) => [key, hash(JSON.stringify(pieces))]));
  return { parts, glb: hash(project.read(build(project, item).output, 20 * 1024 * 1024)) };
}

export function revise(root, tokens) {
  const service = projectService(root);
  const measure = measureArguments(tokens);
  const initial = identity(root);
  const revisions = [];
  let previous = initial;
  let cameras;
  for (const { text, key, value, changes } of requests) {
    const id = file + '#' + key;
    const { fingerprint, controls, shots } = service.inspect(target);
    const before = service.source(file);
    const motion = () => shots.map(({ range }) => service.camera(target, range[0]));
    cameras ??= motion();
    const { sha256: expectedSha256 } = controls.find(control => control.id === id);
    const args = { target, id, value, expectedSha256, fingerprint };
    const { details } = service.editControl({ ...args, apply: true });
    assert.ok(details.applied);
    const { before: find, after } = details.patch;
    const patch = { path: file, target, mode: 'replace', declaration: key, find, text: after, expectedSha256 };
    const replace = { path: file, target, mode: 'file', text: service.source(file).text, expectedSha256 };
    // All three representations describe the same exact edit.
    controlInput.parse(args);
    patchInput.parse(patch);
    patchInput.parse(replace);
    assert.equal(spliceSource(before, patch), replace.text);
    assert.equal(spliceSource(before, replace), replace.text);
    assert.deepEqual(motion(), cameras);
    const current = identity(root);
    assert.deepEqual(Object.keys(current.parts), Object.keys(previous.parts));
    assert.deepEqual(Object.keys(current.parts).filter(key => current.parts[key] !== previous.parts[key]), changes);
    assert.equal(current.glb === previous.glb, changes.length === 0);
    revisions.push({ text, args, changes, ...current, sizes: {
      control: measure(args), patch: measure(patch), replaceModule: measure(replace),
    } });
    previous = current;
  }
  const cameraSamples = cameras.map(shot => shot.samples.length);
  assert.deepEqual(cameraSamples, [42, 78]);
  return { cameraSamples, tokenizer: tokens ? 'js-tiktoken@1.0.21/o200k_base' : null, initial, revisions };
}

async function deliver(root, options) {
  const begin = performance.now();
  const batch = await renderBatch(root, 'variants.json', options);
  const seconds = (performance.now() - begin) / 1000;
  assert.equal(batch.status, 'succeeded', `See ${batch.report} for render diagnostics`);
  const editions = [];
  for (const { id, delivery: film, fingerprint, actual } of batch.variants) {
    const check = await verifyFilm(root, film.manifest, { compare: true });
    assert.equal(check.video.frames, actual.frames);
    assert.equal(check.audio.samples, actual.audioSamples);
    const wav = hash(readFileSync(resolve(root, film.audio)));
    editions.push({ id, fingerprint, reusedFrames: film.reusedFrames, reusedDelivery: film.reusedDelivery,
      renderer: film.renderer, frameDigest: film.frameDigest, wav, ...check });
  }
  return { report: batch.report, seconds, editions };
}

// Keep hashes and encoder fidelity alongside the frame counts. The complete
// arguments, byte hashes and decoder measurements remain in the working folder.
export function summarize(original, revised, edits) {
  let reused = 0, total = 0;
  const editions = revised.editions.map((now, index) => {
    const prior = original.editions[index];
    const same = now.id !== 'golden-hour';
    assert.equal(prior.id, now.id);
    assert.equal(prior.reusedFrames, 0);
    assert.equal(prior.reusedDelivery, false);
    assert.deepEqual(now.video, prior.video);
    assert.deepEqual(now.renderer, prior.renderer);
    assert.equal(now.audio.comparedSamples, prior.audio.comparedSamples);
    assert.equal(now.reusedFrames, same ? now.video.frames : 0);
    assert.equal(now.reusedDelivery, same);
    assert.equal(prior.wav, now.wav);
    for (const key of ['fingerprint', 'sha256', 'frameDigest']) assert.equal(prior[key] === now[key], same);
    reused += now.reusedFrames;
    total += now.video.frames;
    const metric = ({ sha256, comparison, audio, frameDigest, warnings }) => {
      assert.equal(comparison.frameDigest, frameDigest);
      assert.equal(comparison.digestInManifest, true);
      assert.equal(audio.comparedSamples, audio.samples);
      assert.deepEqual(warnings, []);
      assert.deepEqual(audio.decoded.clippedSamples, [0, 0]);
      return { sha256, frameDigest, meanSSIM: comparison.meanSSIM, minSSIM: comparison.minSSIM,
        psnrDb: comparison.psnrDb, decodedLufs: audio.decoded.loudnessLufs };
    };
    const checked = metric(now);
    return { id: now.id, dimensions: [now.video.width, now.video.height], frames: now.video.frames,
      reused: now.reusedFrames, samples: now.audio.comparedSamples, wav: now.wav, original: metric(prior),
      ...(!same && { revised: checked }) };
  });
  assert.deepEqual([total, reused], [360, 240]);
  const { tokenizer, initial, revisions } = edits;
  return { renderer: original.editions[0].renderer,
    originalSeconds: original.seconds, revisedSeconds: revised.seconds, total, reused, rendered: total - reused, editions,
    tokenizer, initial, revisions: revisions.map(({ text, args, changes, parts, glb, sizes }) => ({
      text, args, changes, hashes: Object.fromEntries(changes.map(key => [key, parts[key]])), glb, sizes,
    })) };
}

async function run(directory, { chrome, tokens, 'edits-only': editsOnly }) {
  const options = chrome ? { renderer: 'webgl', chrome } : { renderer: 'software' };
  const root = createCampaign(directory);
  let original;
  if (!editsOnly) {
    original = await deliver(root, options);
    writeFileSync(resolve(root, 'original.json'), json(original));
  }
  const edits = revise(root, tokens);
  const editPath = resolve(root, 'edits.json');
  writeFileSync(editPath, json(edits));
  if (editsOnly) return console.log(editPath);
  const revised = await deliver(root, options);
  writeFileSync(resolve(root, 'revised.json'), json(revised));
  const proof = summarize(original, revised, edits);
  const output = resolve(root, 'proof.json');
  writeFileSync(output, json(proof));
  console.log(output);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values, positionals } = parseArgs({
    options: { chrome: { type: 'string' }, tokens: { type: 'string' }, 'edits-only': { type: 'boolean' } },
    allowPositionals: true,
  });
  if (positionals.length !== 1) throw new Error('Pass a new directory. Options include --chrome PATH, --tokens DIR and --edits-only.');
  await run(positionals[0], values);
}
