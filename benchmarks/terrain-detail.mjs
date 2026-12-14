// Walk the whole move. Compare both the full field and, on a switch,
// the previous choice of detail drawn again from the NEW camera.
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { decodeStill } from '../src/ingest.mjs';
import { openOfflineBrowser } from '../src/offline-webgl.mjs';
import { core, json, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';
import { pictureDifference } from './picture-difference.mjs';

const { values } = parseArgs({ options: { chrome: { type: 'string' }, output: { type: 'string' } } });
const width = 320, height = 180;
const root = mkdtempSync(join(tmpdir(), 'switchback-'));
const plan = (() => {
  try {
    initializeProject(root, 'stage');
    copyFileSync(new URL('../docs/examples/switchback.rg', import.meta.url), join(root, 'main.rg'));
    const project = loadProject(root);
    return project.plan(project.target('Switchback'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
})();
const film = core.timeline(plan.value);
const fps = core.asNumber(plan.fps);
assert.equal(fps, 24);
const frames = 5 * fps;
const renderer = await openOfflineBrowser(width, height, values.chrome ?? process.env.RIFFGLASS_CHROME, { renderer: 'webgl' });
const records = [];
const count = mesh => mesh.reduce((sum, part) => sum + part.polygons.length, 0);
const selected = scene => scene.objects.filter(({ id }) => id.startsWith('patch'));
const triangles = scene => selected(scene).reduce((sum, object) => sum + count(object.mesh), 0);
const fullTriangles = 128 * 128 * 2;
let previous;
try {
  for (let frame = 0; frame < frames; frame++) {
    const scene = film.sample(core.fraction(BigInt(frame), BigInt(fps)));
    assert.equal(selected(scene).length, 16);
    const full = { ...scene, objects: scene.objects.map(o => o.full ? { ...o, mesh: o.full } : o) };
    assert.equal(triangles(full), fullTriangles);
    const prior = previous && selected(previous);
    const changed = prior && selected(scene).some((o, i) => o.mesh !== prior[i].mesh);
    const shots = [scene, full];
    if (changed) shots.push({ ...scene, objects: previous.objects });
    const [actual, reference, before] = (await renderer.render(shots)).map(b => decodeStill(b, width).pixels);
    records.push({
      frame, triangles: triangles(scene), ...pictureDifference(actual, reference),
      ...(changed && { transition: pictureDifference(actual, before) }),
    });
    previous = scene;
  }
} finally {
  await renderer.close();
}
const avg = samples => samples.reduce((a, b) => a + b) / samples.length;
const switches = records.filter(r => r.transition);
assert.ok(switches.length > 0);
const worst = measure => records.reduce((a, b) => measure(a) >= measure(b) ? a : b).frame;
const averageTriangles = avg(records.map(r => r.triangles));
const summary = {
  fullTriangles, averageTriangles, reduction: 1 - averageTriangles / fullTriangles,
  meanRGB: avg(records.map(r => r.meanRGB)),
  worstFrame: worst(r => r.meanRGB), peakMeanRGB: Math.max(...records.map(r => r.meanRGB)),
  worstP95MaxRGB: Math.max(...records.map(r => r.p95MaxRGB)),
  switches: switches.length, worstSwitch: worst(r => r.transition?.meanRGB ?? -1),
  peakSwitchMeanRGB: Math.max(...switches.map(r => r.transition.meanRGB)),
  peakSwitchShareOver8: Math.max(...switches.map(r => r.transition.shareOver8)),
};
const report = { fingerprint: plan.fingerprint, renderer: renderer.profile, width, height, fps, frames, summary, records };
if (values.output) writeFileSync(values.output, json(report));
console.log(json(values.output ? summary : report));
