import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import validator from 'gltf-validator';
import { openProject } from 'riffglass';
import { revise } from '../benchmarks/campaign.mjs';
import { createCampaign } from '../docs/examples/solstice-campaign/create.mjs';
import { preflightBatch } from '../src/batch.mjs';
import { format } from '../src/format.mjs';
import { framing } from '../src/framing.mjs';
import { build, prepareRender } from '../src/jobs.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { core, hash, loadProject } from '../src/project.mjs';

const environment = JSON.parse(readFileSync(new URL('../docs/benchmarks/demos/solstice-campaign/environment.json', import.meta.url)));
const sourceHash = path => hash(readFileSync(path, 'utf8').replaceAll('\r\n', '\n'));

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'riffglass-campaign-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

test('Les Heures preserves the Solstice recipes and creates a formatted standalone project', t => {
  const home = fixture(t);
  const path = join(home, 'working');
  const root = createCampaign(path);
  for (const [name, checksum] of Object.entries(environment.inputSha256)) {
    if (name.endsWith('.rg') || name === 'variants.json') assert.equal(sourceHash(join(root, name)), checksum, name);
  }
  const shared = readFileSync(join(root, 'solstice.rg'), 'utf8');
  const service = projectService(root);
  const original = readFileSync(new URL('../docs/examples/solstice.rg', import.meta.url), 'utf8');
  for (const recipe of ['Cap', 'Seal', 'Blossom', 'name', 'origin', 'chime']) {
    const text = service.readSection({ path: 'solstice.rg', declaration: recipe }).text;
    assert.ok(text.startsWith('pub ') && original.includes(text.slice(4)), recipe);
  }
  assert.ok(original.includes(service.readSection({ path: 'solstice.rg', declaration: 'gilt' }).text));
  assert.ok(!shared.includes('video Solstice'));
  assert.throws(() => createCampaign(path, 'blue-hour'), { code: 'EEXIST' });
  assert.throws(() => createCampaign(join(home, 'unknown'), 'unknown'), /Choose an edition/);
  assert.equal(existsSync(join(home, 'unknown')), false);
  const sources = new Map();
  loadProject(root, sources);
  for (const [file, source] of sources) assert.equal(format(file, source), source);
});

test('an optional vocabulary keeps both campaign exports and the existing variants intact', t => {
  const home = fixture(t);
  const before = loadProject(createCampaign(join(home, 'plain')));
  const root = createCampaign(join(home, 'with-names'), undefined, { directions: true });
  const named = loadProject(root);
  const text = readFileSync(join(root, 'brief.rg'), 'utf8');
  assert.equal(format('brief.rg', text), text);
  for (const name of ['Campaign', 'Flacon']) {
    assert.equal(named.plan(named.target(name)).fingerprint, before.plan(before.target(name)).fingerprint);
  }
  assert.equal(preflightBatch(root, 'variants.json').status, 'ready');
  const film = createCampaign(join(home, 'one'), 'golden-hour', { directions: true });
  const from = openProject(film);
  const edit = from.proposeControl('Campaign', 'Set the bottle color to plum');
  assert.equal(edit.name, 'enamel');
  assert.equal(edit.value, '#52213c');
  assert.deepEqual(edit.affectedTargets, ['Campaign', 'Flacon']);
  assert.deepEqual(from.proposeControl('Campaign', 'Set duration to 6s').affectedTargets, ['Campaign']);
  assert.equal(from.proposeControl('Campaign', 'Set silhouette to hourglass').value, 3);
  assert.equal(from.proposeControl('Flacon', 'Set rim color to ice').status, 'declined');
});

async function checkBottle(project, id) {
  const asset = build(project, project.target('Flacon'));
  const glb = readFileSync(join(project.root, asset.output));
  const { info, issues } = await validator.validateBytes(glb);
  assert.equal(issues.numErrors, 0);
  assert.equal(issues.numWarnings, 0);
  const finish = id === 'blue-hour' ? 'KHR_materials_iridescence' : 'KHR_materials_clearcoat';
  assert.ok(info.extensionsUsed.includes('KHR_materials_anisotropy'));
  assert.ok(info.extensionsUsed.includes(finish));
  const model = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)));
  const enamel = model.materials.find(material => material.extras?.riffglassPart === 'vessel');
  assert.ok(enamel.extensions[finish], id);
  assert.ok(enamel.normalTexture, id);
  const parts = new Set(model.meshes[0].primitives.map(primitive => primitive.extras.riffglassPart));
  assert.deepEqual(parts, new Set(['vessel', 'foot', 'stopper', 'label/house', 'label/rim', 'label/paper',
    'label/seal', 'label/perfume']));
  const { bounds, triangles } = JSON.parse(readFileSync(join(project.root, asset.manifest))).asset;
  const documented = { 'golden-hour': 15160, 'blue-hour': 15676, afterglow: 15088 };
  assert.equal(triangles, documented[id], id);
  return bounds;
}

test('all three Studio editions match batch fingerprints, frame the label and export distinct bottles', async t => {
  const home = fixture(t);
  const root = createCampaign(join(home, 'campaign'));
  const report = preflightBatch(root, 'variants.json');
  assert.equal(report.status, 'ready');
  assert.deepEqual(report.variants.map(item => [item.id, item.actual.frames, item.actual.audioSamples]), [
    ['golden-hour', 120, 240000], ['blue-hour', 96, 192000], ['afterglow', 144, 288000],
  ]);
  const widths = new Set();
  for (const [index, { id, actual, fingerprint }] of report.variants.entries()) {
    const opened = loadProject(createCampaign(join(home, id), id));
    const recording = environment.films[index];
    assert.equal(sourceHash(join(opened.root, 'brief.rg')), recording.brief);
    const [[minX, maxX], [base, top]] = await checkBottle(opened, id);
    assert.equal(base, 0);
    assert.equal(top, 1.996);
    widths.add(maxX - minX);
    const { width, height, frames } = actual;
    const shot = prepareRender(opened, opened.target('Campaign'), { size: width + 'x' + height, shot: 'edition' });
    assert.equal(shot.plan.fingerprint, fingerprint);
    const { timeline, fps, first } = shot;
    assert.equal(first, Math.round(frames * 0.35));
    assert.equal(core.compare(timeline.shots[1].start, core.frameTime(first, fps)), 0);
    const close = timeline.sample(core.frameTime(first - 1, fps));
    assert.equal(close.view.lens.aperture, 0.042);
    assert.ok(!close.objects.some(node => node.id === 'signature'));
    const settings = { margin: 0.05, stride: shot.last - first - 1 };
    const bottle = framing(shot, { ...settings, subject: 'flacon' });
    const title = framing(shot, { ...settings, subject: 'signature' });
    assert.equal(bottle.flagged + title.flagged, 0, id);
    for (const [i, frame] of title.samples.entries()) {
      const product = bottle.samples[i].subject;
      assert.ok(product.visibility > 0.97, id);
      assert.equal(frame.subject.visibility, 1);
      const [left, , , bottom] = frame.subject.extent.rect;
      const [, top, right] = product.extent.rect;
      assert.ok(width > height ? right < left : bottom < top, id);
    }
  }
  assert.equal(widths.size, 3);
});

test('both running time limits keep the score in sync and out-of-bounds controls fail early', t => {
  const root = createCampaign(join(fixture(t), 'campaign'));
  const spec = JSON.parse(readFileSync(join(root, 'variants.json')));
  const [wide] = spec.variants;
  const timed = (id, seconds, duration) => ({ ...wide, id, controls: { 'brief.rg#runtime': seconds },
    expect: { ...wide.expect, duration, frames: seconds * 24, audioSamples: seconds * 48000 } });
  spec.variants = [timed('short', 3, '3'), timed('long', 7.5, '15/2'), timed('invalid', 8, '8')];
  const { variants } = preflightBatch(root, Buffer.from(JSON.stringify(spec)));
  assert.deepEqual(variants.map(item => item.status), ['ready', 'ready', 'invalid']);
  assert.equal(variants[2].diagnostics[0].code, 'RG429');
  assert.equal(existsSync(join(root, 'build')), false);
});

test('the revision script preserves every camera sample and six bottle parts', {
  skip: process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, t => {
  const root = createCampaign(join(fixture(t), 'campaign'));
  const { initial, cameraSamples, revisions } = revise(root);
  assert.deepEqual(cameraSamples, [42, 78]);
  assert.deepEqual(revisions.map(item => item.changes), [['label/perfume'], ['vessel'], []]);
  const final = revisions.at(-1);
  const changed = Object.keys(initial.parts).filter(key => initial.parts[key] !== final.parts[key]);
  assert.deepEqual(changed.sort(), ['label/perfume', 'vessel']);
  assert.equal(revisions[1].glb, final.glb);
  for (const { sizes } of revisions) {
    assert.ok(sizes.patch.bytes < sizes.control.bytes);
    assert.ok(sizes.control.bytes < sizes.replaceModule.bytes);
  }
});
