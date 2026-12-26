// Isolate the contribution of each effect on the actual authored camera and
// shutter, without changing source, input pins, lighting on other passes or
// the production frame cache. Requires Chrome with a float color attachment.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeStill } from '../src/ingest.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { core, loadProject } from '../src/project.mjs';
import { frameExposure } from '../src/render-quality.mjs';

const project = loadProject(join(import.meta.dirname, '../docs/examples/sable-pass'));
const { fps, value, fingerprint } = project.plan(project.target('BlackwaterRS'));
const timeline = core.timeline(value);
const width = 960, height = 540, temporal = 12;
const exposure = frameExposure(timeline, fps, { temporal, shutterDegrees: 180 });
const folder = join(import.meta.dirname, '../build/blackwater-effects');
mkdirSync(folder, { recursive: true });

function lighting(overrides) {
  return scene => ({ ...scene, light: { ...scene.light, ...overrides } });
}

// The online and offline renderers use the unrotated instance mesh when
// present. Edit it once, leaving the shared original untouched.
function overrideMesh(match, change) {
  const changed = new WeakMap();
  function replace(object) {
    if (!changed.has(object.mesh)) changed.set(object.mesh, object.mesh.map(change));
    return { ...object, mesh: changed.get(object.mesh) };
  }
  return scene => ({ ...scene, objects: scene.objects.map(object => {
    if (!match.test(object.id)) return object;
    return object.instance ? { ...object, instance: replace(object.instance) } : replace(object);
  }) });
}

const trees = o => /^bw-(fir|copse)-/.test(o.id);
const checks = [
  [55, 'lamps', overrideMesh(/^bw-car$/, p => p.material?.emissive
    ? { ...p, material: { ...p.material, emissive: '#000000' } } : p)],
  [55, 'bloom', lighting({ bloom: undefined })],
  [119, 'firs', scene => ({ ...scene, objects: scene.objects.filter(o => !trees(o)) })],
  [119, 'road', overrideMesh(/^bw-ground-/, ({ texture, normalMap, surfaceMap, ...p }) => p)],
  [119, 'mist', lighting({ mist: undefined })],
  [119, 'grade', lighting({ tone: 'none', exposure: 1 })],
  [155, 'reflection', overrideMesh(/^bw-pool$/, ({ mirror, ...p }) => p)],
];

function compare(a, b) {
  const left = decodeStill(a, width).pixels;
  const right = decodeStill(b, width).pixels;
  assert.equal(left.length, width * height * 4);
  assert.equal(right.length, left.length);
  let pixels = 0, peak = 0, sum = 0;
  for (let i = 0; i < left.length; i += 4) {
    let high = 0;
    for (let c = i; c < i + 3; c++) {
      const diff = Math.abs(left[c] - right[c]);
      sum += diff;
      high = Math.max(high, diff);
    }
    if (high >= 3) pixels++;
    peak = Math.max(peak, high);
  }
  return { pixels, peak, rgbMeanAbsolute: sum / (width * height * 3) };
}

const browser = await openOfflineBrowser(width, height, process.env.RIFFGLASS_CHROME, { temporal });
const report = { fingerprint, renderer: browser.profile, width, height, temporal, checks: [] };
try {
  for (const frame of new Set(checks.map(([frame]) => frame))) {
    const poses = exposure(frame).map(time => timeline.sample(time));
    const firs = poses[0].objects.filter(trees);
    assert.equal(firs.length, 374);
    assert.equal(new Set(firs.map(o => o.instance?.mesh ?? o.mesh)).size, 2);
    const [full] = await browser.render(poses);
    writeFileSync(join(folder, frame + '.png'), full);
    for (const [at, effect, remove] of checks) {
      if (at !== frame) continue;
      const [without] = await browser.render(poses.map(remove));
      writeFileSync(join(folder, frame + '-without-' + effect + '.png'), without);
      const result = { frame, effect, ...compare(full, without) };
      console.log(result);
      report.checks.push(result);
    }
    const [again] = await browser.render(poses);
    assert.ok(full.equals(again), 'Re-rendering the full frame changed pixels at ' + frame);
  }
} finally {
  await browser.close();
}
writeFileSync(join(folder, 'report.json'), JSON.stringify(report, null, 2) + '\n');
for (const { effect, pixels } of report.checks) assert.ok(pixels > 0, effect + ' did not change the image');
