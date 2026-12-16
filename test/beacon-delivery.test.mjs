import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { verifyBeacon } from '../benchmarks/authoring/beacon-delivery.mjs';
import { provenance } from '../src/artifacts.mjs';
import { build, prepareRender, renderPrepared } from '../src/jobs.mjs';
import { hash, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const source = `
const Beacon = merge([
    box(0.8m, 0.2m, 0.6m).at(0m, -0.5m, 0m).paint("#134268"),
    box(0.25m, 1m, 0.25m).paint("#134268"),
    box(0.5m, 0.2m, 0.2m).at(0.12m, 0.6m, 0m).paint("#ffd730")
])
export Beacon to "models/beacon.glb"
video BeaconFilm { sequence [Beacon.turntable(2s, id = "lantern")] }
export BeaconFilm to "films/beacon.mp4" at 30fps
`;

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'rg-beacon-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  initializeProject(dir, 'stage');
  const entry = join(dir, 'main.rg'), template = readFileSync(entry, 'utf8');
  const set = text => writeFileSync(entry, template + text);
  set(source);
  const project = loadProject(dir);
  return { dir, project, set };
}

async function failure(dir, stage, pattern) {
  const report = await verifyBeacon(dir);
  assert.equal(report.passed, false);
  assert.equal(report.failure?.stage, stage, JSON.stringify(report));
  assert.match(report.errors[0], pattern);
  return report;
}

test('Beacon checks the visible exported mesh and its turn independently of the camera', async t => {
  const { dir, set } = fixture(t);
  const good = await failure(dir, 'glb', /Missing/);
  assert.equal(good.motion.subject, 'lantern');
  assert.ok(good.motion.worldDegrees > 170 && good.motion.viewDegrees > 170);
  assert.equal(good.motion.samples.at(-1).frame, 59);
  assert.ok(good.motion.samples.every(row => row.visible > 0));
  for (const [old, edit, why] of [
    ['Beacon.turntable', 'Beacon.orbit', /rotation/],
    // The camera follows the same ten-degree arc. The lantern stays nearly face-on.
    ['2s, id = "lantern")', `2s, id = "lantern", yaw = 10deg).withViews([
        viewKey(0s, perspective(point3(0m, 0m, 4m), point3(0m, 0m, 0m))),
        viewKey(2s, perspective(point3(0.694593m, 0m, 3.939231m), point3(0m, 0m, 0m)), "linear")])`, /rotation/],
    ['2s, id', '2s, yaw = 0deg, id', /rotation/],
    ['Beacon.turntable', 'Beacon.at(0m, 0.1m, 0m).turntable', /mesh/],
    ['id = "lantern")', 'id = "lantern").withView(perspective(point3(0m, 0m, 3m), point3(0m, 0m, 4m)))', /visible/],
    ['30fps', '24fps', /30 fps/],
    ['2s, id', '1.99s, id', /2 seconds/],
  ]) {
    set(source.replace(old, edit));
    await failure(dir, 'motion', why);
  }
  set(source.replace('#ffd730', '#134268'));
  await failure(dir, 'asset', /colors/);
  assert.equal(existsSync(join(dir, 'build')), false);
});

test('Beacon checks GLB bytes against current source and never renders a missing movie', async t => {
  const { dir, project, set } = fixture(t);
  const made = build(project, project.target('Beacon'));
  const checked = await failure(dir, 'film', /Missing/);
  const glb = join(dir, made.output), manifest = join(dir, made.manifest);
  const bytes = readFileSync(glb);
  assert.equal(checked.glb.sha256, hash(bytes));
  assert.equal(checked.glb.errors, 0);
  assert.equal(existsSync(join(dir, 'build/films/beacon.mp4')), false);
  set(source.replace('0.12m', '0.1m'));
  await failure(dir, 'glb', /stale/);
  set(source);
  const altered = Buffer.from(bytes);
  altered[0] ^= 1;
  writeFileSync(glb, altered);
  const record = JSON.parse(readFileSync(manifest));
  record.outputs['models/beacon.glb'].sha256 = hash(altered);
  writeFileSync(manifest, JSON.stringify(record));
  await failure(dir, 'glb', /current mesh/);
  assert.deepEqual(readFileSync(glb), altered);
});

test('Beacon rejects a stale movie or unrelated sequence before starting a decoder', async t => {
  const { dir, project } = fixture(t);
  build(project, project.target('Beacon'));
  const { plan, details } = prepareRender(project, project.target('BeaconFilm'));
  const manifest = join(dir, 'build/films/beacon.video.manifest.json');
  mkdirSync(join(dir, 'build/films'));
  const profile = { ...details, renderer: { backend: 'software' }, sequence: 'build/_frames/' + 'a'.repeat(24) };
  writeFileSync(manifest, provenance({ ...plan, fingerprint: '0'.repeat(64) }, [], profile));
  await failure(dir, 'film', /stale/);
  writeFileSync(manifest, provenance(plan, [], profile));
  await failure(dir, 'film', /cached sequence/);
});

test('Beacon verifies the decoded full movie against the captured frames and the current plan', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1', timeout: 90000,
}, async t => {
  const { dir, project, set } = fixture(t);
  build(project, project.target('Beacon'));
  const options = { size: '320x180' };
  const delivery = renderPrepared(project, prepareRender(project, project.target('BeaconFilm'), options), options);
  const report = await verifyBeacon(dir);
  assert.ok(report.passed, JSON.stringify(report));
  assert.equal(report.mp4.frames, 60);
  assert.equal(report.mp4.frameDigest, delivery.frameDigest);
  assert.equal(report.mp4.comparedSamples, 96000);
  set(source.replace('2s, id', '2s, yaw = 270deg, id'));
  const edited = loadProject(dir);
  build(edited, edited.target('Beacon'));
  await failure(dir, 'film', /stale/);
  set(source);
  build(project, project.target('Beacon'));
  rmSync(join(dir, delivery.output));
  await failure(dir, 'film', /Missing/);
});
