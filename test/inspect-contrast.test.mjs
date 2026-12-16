import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { projectService } from '../src/mcp/project-service.mjs';
import { pngPixels } from '../src/png-input.mjs';
import { initializeProject } from '../src/templates.mjs';

function open(t) {
  const root = mkdtempSync(join(tmpdir(), 'inspect-edge-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  writeFileSync(join(root, 'main.rg'), `
const origin = point3(0m, 0m, 0m)
const lens = orthographic(point3(0m, 0m, 5m), origin, 4m)
const base = box(3.5m, 3m, 0.1m).at(0m, 0m, -0.2m).paint("#282828").namedPart("case")
const dark = box(1m, 1m, 0.1m).paint("#282828").namedPart("pad")
const blank = box(1m, 1m, 0.1m).paint("#fcfcfc")
const bright = blank.namedPart("pad")
const left = object3d("a", bright, point3(-1m, 0m, 0m))
const right = object3d("b", bright, point3(1m, 0m, 0m))
const grey = object3d("grey", dark, point3(-1m, 0m, 0m))
const shelf = object3d("shelf", base, origin)
const moved = object3d("a", bright, point3(-2m, 0m, 0m))
const pane = object3d("pane", bright.opacity(0.5), point3(1m, 0m, 1m))
const wall = object3d("wall", base, point3(0m, 0m, 1m))
const half = object3d("half", dark, point3(-0.5m, 0m, 1m))
const Lit = scene3d([left, right, shelf], lens).lit(point3(0m, 2m, 4m))
video Proof {
    sequence [
        sceneShot(Lit, 1s),
        sceneShot(scene3d([grey, right, shelf], lens).lit(point3(0m, 2m, 4m)), 1s),
        sceneShot(scene3d([left, right, wall], lens).lit(point3(0m, 2m, 4m)), 1s),
        sceneShot(scene3d([left, right, shelf, half], lens).lit(point3(0m, 2m, 4m)), 1s),
        sceneShot(scene3d([moved, shelf], lens).lit(point3(0m, 2m, 4m)), 1s),
        sceneShot(scene3d([left, right, pane], lens).lit(point3(0m, 2m, 4m)), 1s),
        sceneShot(scene3d([left, right], lens), 1s)
    ]
}
const pads = merge([blank.at(-1m, 0m, 0m), blank.at(1m, 0m, 0m)]).namedPart("pad")
const Model = merge([base, pads])
export Model to "model.glb"
export Proof to "proof.mp4" at 12fps
`);
  return openProject(root);
}

const options = { part: 'pad', size: '128x128', subject: 'a' };
function read(sdk, second, subject = 'a') {
  return sdk.inspect('Proof', { ...options, subject, frames: [second * 12] }).report.tiles[0];
}

test('contrast counts one of two instances using the visible raster, independently of the ray grid', t => {
  const sdk = open(t);
  const a = read(sdk, 0), b = read(sdk, 0, 'b');
  assert.deepEqual(a.contrast, b.contrast);
  assert.equal(a.contrast.pixels, 32 * 32);
  assert.equal(a.contrast.pairs, 4 * 32);
  assert.equal(a.contrast.excludedPairs, 0);
  assert.equal(a.contrast.touchesBorder, false);
  assert.equal(a.contrast.nearEqualPairs, 0);
  assert.ok(a.contrast.deltaE.p10 > 0.2);
  const same = read(sdk, 1, 'grey');
  assert.equal(same.contrast.pixels, 1024);
  assert.equal(same.contrast.deltaE.p90, 0);
  assert.equal(same.contrast.nearEqualFraction, 1);
  assert.equal(same.subject.visibility, 1);
});

test('an occluded piece has no boundary, and clipped edges never count the outside of the picture', t => {
  const sdk = open(t);
  const hidden = read(sdk, 2);
  assert.equal(hidden.contrast.pixels, 0);
  assert.equal(hidden.contrast.pairs, 0);
  assert.equal(hidden.contrast.deltaE, null);
  assert.equal(hidden.contrast.nearEqualFraction, null);
  const partial = read(sdk, 3);
  assert.equal(partial.contrast.pixels, 16 * 32);
  assert.equal(partial.contrast.pairs, 96);
  const clipped = read(sdk, 4);
  assert.equal(clipped.contrast.pixels, 16 * 32);
  assert.equal(clipped.contrast.touchesBorder, true);
  assert.equal(clipped.contrast.pairs, 64);
  assert.deepEqual(read(sdk, 5).contrast, { reason: 'transparent' });
  assert.deepEqual(read(sdk, 6).contrast, { reason: 'requires-single-lit-view' });
});

test('one key selects both pieces, rendered pixels stay identical, and MCP sees the same measurements', t => {
  const sdk = open(t), request = { views: ['front', 'back'], size: '128x128' };
  const bare = sdk.inspect('Model', request);
  const selected = sdk.inspect('Model', { ...request, part: 'pad' });
  const { report } = selected;
  const visible = report.tiles[0].contrast;
  assert.equal(report.tiles[1].contrast.pixels, 0);
  assert.equal(bare.report.tiles[0].contrast, undefined);
  const pixels = pngPixels(selected.png, report.width, report.height);
  const original = pngPixels(bare.png, report.width, report.height);
  let white = 0;
  for (let y = 0; y < 128; y++) {
    const start = y * report.width * 4;
    const end = start + report.width * 4;
    assert.deepEqual(pixels.subarray(start, end), original.subarray(start, end));
    for (let i = start; i < start + 128 * 4; i += 4) if (pixels[i] > 128) white++;
  }
  assert.ok(white > 0);
  assert.equal(visible.pixels, white);
  const service = projectService(sdk.root);
  const response = service.inspection({ target: 'Model', ...request, part: 'pad' });
  assert.deepEqual(response.report, report);
});
