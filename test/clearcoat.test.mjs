import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pictureDifference } from '../benchmarks/picture-difference.mjs';
import { openProject } from '../src/api.mjs';
import { graphics } from '../src/artifacts.mjs';
import { decodeStill } from '../src/ingest.mjs';
import { openOfflineWebGL } from '../src/offline-webgl.mjs';
import { core, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

function studio(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-coat-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  writeFileSync(join(root, 'main.rg'), `
input grain: Texture = relief(noise(64, 4, 5), 20)
input studio: Texture = stripes(128, 8, "#effaff", "#293862")
const eye = perspective(point3(0m, 0m, 4m), point3(0m, 0m, 0m), 40deg)
const glow = box(16m, 10m, 0.2m).paint("#000000").material(0, 1, "#808080")
const bulb = glow.material(0, 1, "#ff8040", emissiveStrength = 4)
export bulb to "lamp.glb"
const metal = sphere(0.81m, 48).smooth().paint("#9b210b").material(0.8, 0.7)
asset Show() -> Mesh {
    return merge([
        metal.at(-0.86m, 0m, 0m),
        metal.clearcoat(0.95, 0.16).at(0.86m, 0m, 0m)
    ])
}
fn display(mesh: Mesh) -> Clip {
    let stage = scene3d([object3d("ball", mesh, point3(0m, 0m, 0m))], eye)
        .lit(point3(1m, 2m, 1m), sunStrength = 2, skyStrength = 0.6)
        .withSkyImage(studio, 1)
        .withLamp(point3(0.45m, 0.3m, 2.5m), "#ffcc95", 4, 6m)
        .graded(1, "aces")
    return sceneShot(stage, 1s)
}
fn flat(mesh: Mesh, view: View3D) -> Clip {
    return sceneShot(scene3d([object3d("plate", mesh, point3(0m, 0m, 0m))], view)
        .lit(point3(1m, 0m, 1m), sunStrength = 0, skyStrength = 0), 1s)
}
video Paint {
    sequence [
        display(Show()), display(Show().clearcoat(0)),
        display(Show().withNormalMap(grain, 0.25, 2).smoothTextures()),
        flat(glow, eye), flat(glow.clearcoat(), eye),
        flat(glow.clearcoat(), perspective(point3(4m, 0m, 0.65m), point3(0m, 0m, 0m))),
        sceneShot(scene3d([object3d("hot", bulb, point3(0m, 0m, 0m))], eye)
            .lit(point3(0m, 1m, 0m), sunStrength = 0, skyStrength = 0).graded(0.125, "none"), 1s),
        flat(bulb.material(0, 1, "#ff8040", 0), eye)
    ]
}
export Show to "show.glb"
export Paint to "paint.mp4" at 24fps
`);
  const project = loadProject(root);
  const timeline = core.timeline(project.plan(project.target('Paint')).value);
  return { root, sample: i => timeline.sample(core.decimal(i)) };
}
const width = 240, height = 160;
function draw(scene) {
  const surface = graphics.raster(width, height);
  graphics.draw(surface, scene);
  return surface.pixels;
}

test('coat keeps separate material groups and attenuates emitted light most at grazing angles', t => {
  const { sample, root } = studio(t);
  const { groups } = openProject(root).mesh('Show');
  assert.equal(groups.length, 2);
  assert.equal(groups[0].clearcoat, undefined);
  assert.equal(groups[1].clearcoat, 0.95);
  assert.equal(groups[1].clearcoatRoughness, 0.16);
  const center = i => draw(sample(i))[(width * height / 2 + width / 2) * 4];
  assert.equal(center(3), 128);
  assert.ok(Math.abs(center(4) - graphics.srgb(graphics.linear[128] * 0.96)) <= 1);
  assert.ok(center(5) < 105);
  const coated = draw(sample(0));
  const bare = draw(sample(1));
  let strongest = 0;
  for (let i = 0; i < coated.length; i += 4) strongest = Math.max(strongest, coated[i + 2] - bare[i + 2]);
  assert.ok(strongest > 60, `expected a bright neutral highlight, got ${strongest}`);
});

test('emission scales linear radiance before exposure, including zero and values above one', t => {
  const { sample, root } = studio(t);
  assert.equal(openProject(root).mesh('bulb').groups[0].emissiveStrength, 4);
  const center = (height / 2 * width + width / 2) * 4;
  const hot = draw(sample(6)), off = draw(sample(7));
  for (const [channel, code] of [255, 128, 64].entries()) {
    assert.ok(Math.abs(hot[center + channel] - graphics.srgb(graphics.linear[code] / 2)) <= 1);
    assert.equal(off[center + channel], 0);
  }
});

test('WebGL and software agree for coat, normal-mapped paint, a sky image and local lamps, then a bare surface', {
  skip: !process.env.RIFFGLASS_CHROME || process.env.RIFFGLASS_MEDIA_TEST !== '1',
}, async t => {
  const { sample } = studio(t);
  const renderer = await openOfflineWebGL(width, height, process.env.RIFFGLASS_CHROME);
  t.after(() => renderer.close());
  const scenes = [0, 2, 1, 4, 5, 6, 7].map(sample);
  const images = await renderer.render(scenes);
  for (const [i, scene] of scenes.entries()) {
    const actual = decodeStill(images[i], width);
    const delta = pictureDifference(actual.pixels, draw(scene));
    assert.ok(delta.meanRGB < 2 && delta.shareOver8 < 0.04, `scene ${i}: ${JSON.stringify(delta)}`);
  }
});
