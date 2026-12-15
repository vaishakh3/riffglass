// Compiler checks and source writes stay in the host. The model never
// chooses project paths, tool names, revisions, executable content or files.
import assert from 'node:assert/strict';
import { mixWav } from '../src/artifacts.mjs';
import { Diagnostic } from '../src/diagnostic.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { core, hash, loadProject } from '../src/project.mjs';

const target = 'Campaign';
const path = 'brief.rg';
const digest = value => hash(JSON.stringify(value));
const rows = map => Object.fromEntries([...map].map(([key, values]) => [key, digest(values)]));

// Evaluate every authored frame without rasterization. Hash each distinct
// geometry once by reference and retain its position in each object's track.
function film({ fps, value }) {
  const timeline = core.timeline(value);
  const frames = Number(core.ceil(core.mul(timeline.duration, fps)));
  const meshHashes = new WeakMap(), tracks = new Map();
  const views = [], lights = [];
  let parts;
  for (let frame = 0; frame < frames; frame++) {
    const scene = timeline.sample(core.frameTime(frame, fps));
    views.push(scene.view);
    lights.push([scene.background, scene.light]);
    for (const { id, mesh, full, ...pose } of scene.objects) {
      if (!parts && id === 'flacon') parts = rows(Map.groupBy(mesh, part => part.key));
      // Rigid rotation keeps the base mesh in "full" and the transform
      // in "turns". Avoid retaining a transformed copy for each frame.
      const shape = full && pose.turns ? full : mesh;
      if (!meshHashes.has(shape)) meshHashes.set(shape, digest(shape));
      if (!tracks.has(id)) tracks.set(id, []);
      tracks.get(id).push([frame, meshHashes.get(shape), pose]);
    }
  }
  assert.ok(parts);
  return { frames, parts, objects: rows(tracks), camera: digest(views), lighting: digest(lights),
    wav: hash(mixWav(timeline)), shots: timeline.shots.map(({ name, start, end }) => [name, core.show(start), core.show(end)]) };
}

export function inspect(directory) {
  const sources = new Map();
  const project = loadProject(directory, sources);
  const plan = project.plan(project.target(target));
  const controls = [];
  for (const [id, { control, name }] of project.program.declarations) {
    if (!control || control.location.file !== path) continue;
    const { label, description, min, max, unit, value } = control;
    controls.push({ id, key: name, label, description, min, max, unit, value });
  }
  controls.sort((a, b) => a.key < b.key ? -1 : 1);
  assert.equal(controls.length, 9);
  const values = Object.fromEntries(controls.map(({ key, value }) => [key, value]));
  const modules = Object.fromEntries([...sources].filter(([name]) => name !== path).map(([name, src]) => [name, hash(src)]));
  const state = { values, modules, source: hash(sources.get(path)), fingerprint: plan.fingerprint, ...film(plan) };
  return { controls, state };
}

export function commit(directory, { state, controls }, proposal) {
  const [key, value] = proposal;
  const { id } = controls.find(control => control.key === key);
  const service = projectService(directory);
  const args = { target, id, value, fingerprint: state.fingerprint, expectedSha256: state.source };
  let preview;
  try {
    preview = service.editControl(args).details;
  } catch (error) {
    if (!(error instanceof Diagnostic)) throw error;
    return { outcome: 'rejected', diagnostic: error.code };
  }
  assert.equal(preview.applied, false);
  if (preview.sha256 === state.source) return { outcome: 'unchanged' };
  const saved = service.editControl({ ...args, apply: true }).details;
  assert.equal(saved.applied, true);
  assert.equal(saved.sha256, preview.sha256);
  assert.equal(saved.fingerprint, preview.fingerprint);
  return { outcome: 'applied', source: saved.sha256, fingerprint: saved.fingerprint };
}

export function staleProbe(directory, before, after) {
  const service = projectService(directory);
  const key = before.controls.find(control => control.value !== after.state.values[control.key]);
  const args = { target, id: key.id, value: key.value, apply: true,
    fingerprint: before.state.fingerprint, expectedSha256: before.state.source };
  const probes = [args, { ...args, fingerprint: after.state.fingerprint }];
  const codes = ['RG426', 'RG411'];
  for (const [index, input] of probes.entries()) {
    assert.throws(() => service.editControl(input), { code: codes[index] });
    assert.equal(service.source(path).sha256, after.state.source);
  }
  return codes;
}
