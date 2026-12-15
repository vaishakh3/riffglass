// Replay the exact sample-frame checks in environment.json. This test is
// intentionally strict. Run it with the recorded Mesa and Chromium versions.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createCampaign } from '../docs/examples/solstice-campaign/create.mjs';
import { applyControlPatch, controlPatch } from '../src/control-value.mjs';
import { prepareRender } from '../src/jobs.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { hash, json, loadProject } from '../src/project.mjs';
import { frameExposure } from '../src/render-quality.mjs';

if (process.argv.length !== 4) throw new Error('Pass a new directory and a Chromium executable.');
const root = resolve(process.argv[2]);
const evidence = JSON.parse(readFileSync(new URL('../docs/benchmarks/demos/solstice-campaign/environment.json', import.meta.url)));
const { revisions } = JSON.parse(readFileSync(new URL('../docs/examples/solstice-campaign/proof.json', import.meta.url)));
mkdirSync(root);

function projectFor(edition) {
  const path = resolve(root, edition);
  const revision = edition === 'revision';
  createCampaign(path, revision ? undefined : edition);
  const project = loadProject(path);
  if (!revision) return project;
  const name = 'brief.rg';
  let source = project.read(name, 256_000).toString('utf8');
  // Apply the independent edits from the bottom of the brief upward to
  // preserve source coordinates. The recorded hash checks the end result.
  const edits = revisions.map(({ args }) => controlPatch(source, project.program.declarations.get(args.id), args.value));
  for (const patch of edits.sort((a, b) => b.offset - a.offset)) source = applyControlPatch(source, patch);
  project.write(name, source);
  return loadProject(path);
}

const { still, films, replay } = evidence;
const records = [...films, { project: 'golden-hour', size: still.width + 'x' + still.height,
  temporal: 1, shutterDegrees: 0, png: { [still.frame]: still.png }, brief: evidence.inputSha256['brief.rg'] }];
const projects = new Map();
const frames = [];
for (const { project: id, size, temporal, shutterDegrees, png, brief } of records) {
  if (!projects.has(id)) projects.set(id, projectFor(id));
  const project = projects.get(id);
  assert.equal(hash(project.read('brief.rg', 256_000)), brief);
  const item = project.target('Campaign');
  const settings = { size, renderer: 'webgl', ...(temporal === 1 ? {} : { temporal, shutter: shutterDegrees }) };
  const { width, height, plan, timeline, fps } = prepareRender(project, item, settings);
  const exposure = frameExposure(timeline, fps, { temporal, shutterDegrees });
  const browser = await openOfflineBrowser(width, height, process.argv[3], { temporal });
  try {
    assert.deepEqual(browser.profile, evidence.runtime.renderer);
    for (const [index, expected] of Object.entries(png)) {
      const frame = Number(index);
      const [image] = await browser.render(exposure(frame).map(time => timeline.sample(time)));
      const file = `${id}-${size}-t${temporal}-s${shutterDegrees}-f${frame}.png`;
      writeFileSync(resolve(root, file), image, { flag: 'wx' });
      const actual = hash(image);
      frames.push({ file, fingerprint: plan.fingerprint, actual, expected });
      console.log(actual === expected ? 'match' : 'changed', file);
    }
  } finally {
    await browser.close();
  }
}
writeFileSync(resolve(root, 'replay.json'), json({ renderer: evidence.runtime.renderer, frames }));
assert.equal(frames.length, replay.matchedPngs);
assert.deepEqual(frames.filter(row => row.actual !== row.expected), []);
