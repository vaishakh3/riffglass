// Visual review, separate from the protocol. Render the evaluated Model
// export under two inspection cameras. No mesh edits or project writes.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { composeModel, layoutModel } from 'riffglass';
import { encodeGlb, graphics, meshBuffers, png } from '../../../src/artifacts.mjs';
import { compile, reachable } from '../../../src/compiler.mjs';
import { inspectCamera } from '../../../src/framing.mjs';
import { dot } from '../../../src/path-sampling.mjs';
import { core, hash } from '../../../src/project.mjs';
import { positionRays } from '../../../src/ray-poses.mjs';
import { filmText } from '../../../src/typography.mjs';

const [, , output] = process.argv;
assert(output?.endsWith('.png'), 'Use node benchmarks/authoring/layout/views.mjs new-sheet.png');
const cases = readFileSync(new URL('cases.json', import.meta.url));
assert.equal(hash(cases), '651f1c02dfddc7ab64978f48907b4885e1bd95903fea5c9933ddd7740e10ab1b');
const { valid } = JSON.parse(cases);
// Face bearing, then oblique bearing and elevation in degrees. Front is +Z.
const angles = {
  marquee: [0, 32, 24], comb: [0, 58, 19], roller: [90, 123, -21], seal: [0, 38, 29],
  plumb: [0, 28, 27], junction: [-90, -150, 20], finial: [0, 31, 22], parapet: [0, 18, 25],
};
const grid = [107, 61];
const width = 364, height = 208, spatial = 2, background = '#101822';
const sheet = graphics.raster(1620, 1168);
sheet.rect(0, 0, sheet.width, sheet.height, background);
function label(text, x, y, size, color, end = false) {
  const { tile } = filmText(text, 'label', sheet.width, sheet.height, undefined, color, size, true);
  sheet.composite(tile, end ? x - tile.width + 2 : x - 2, Math.round(y - tile.height / 2), 1);
}

// Project the actual vertices onto the screen axes and center each silhouette.
// Back the eye away from the near plane even for the 1 mm assembly.
function sceneFor(mesh, bearing, elevation) {
  const a = bearing * Math.PI / 180, e = elevation * Math.PI / 180;
  const rotate = (x, y, z) => [x * Math.cos(a) + z * Math.sin(a), y, z * Math.cos(a) - x * Math.sin(a)];
  const direction = rotate(0, Math.sin(e), Math.cos(e));
  const { right, up } = graphics.cameraBasis({ eye: direction, target: [0, 0, 0] });
  const points = mesh.flatMap(p => graphics.faces(p).flatMap(face => face.points));
  const ranges = [right, up, direction].map(axis => {
    const values = points.map(p => dot(p, axis));
    const lo = Math.min(...values), hi = Math.max(...values);
    return { span: hi - lo, mid: (hi + lo) / 2 };
  });
  const [x, y, z] = ranges;
  const target = direction.map((v, i) => x.mid * right[i] + y.mid * up[i] + z.mid * v);
  const eye = target.map((v, i) => v + direction[i] * (1 + z.span));
  const size = Math.max(x.span * height / width, y.span) / 0.9;
  return {
    kind: 'scene3d', background, view: { mode: 'orthographic', eye, target, size },
    light: { toSun: rotate(-3, 5, 6).map(v => v / Math.sqrt(70)), sun: '#fff6e7', sunStrength: 1.4,
      sky: '#d8e9ff', skyStrength: 0.62, shadows: 0.6, shadowMaps: { size: 512, levels: 1 } },
    objects: [{ id: 'model', position: [0, 0, 0], yaw: 0, scale: 1, mesh }],
  };
}

function draw(scene, x, y, seen) {
  const hits = new Set();
  const check = inspectCamera(scene, 'model', 0, grid, width, height,
    positionRays(graphics.faces, true), 0.049, hit => hits.add(hit.instance.mesh.parts[hit.triangle].key));
  assert.deepEqual(check.flags, []);
  for (const key of hits) seen.add(key);
  const tile = graphics.raster(width * spatial, height * spatial);
  graphics.draw(tile, scene);
  const frame = graphics.exposure(width, height, spatial);
  frame.add(tile.pixels);
  sheet.composite({ width, height, pixels: frame.resolve() }, x, y, 1);
  return { rect: check.subject.extent.rect, seen: hits.size };
}

label('Eight model layouts', 40, 39, 32, '#f1f5fc');
label('Orthographic views   ·   Each view fitted separately', 1580, 41, 17, '#b9cadc', true);
const rows = [];
for (const [i, { id, layout }] of valid.entries()) {
  const plan = layoutModel(layout);
  const source = composeModel(plan);
  const program = compile('main.rg', () => source);
  const model = program.exports.get('Model').id;
  const mesh = core.createEvaluator([...reachable(program, model)]).evaluate(model);
  const x = 40 + (i % 2) * 796, y = 82 + Math.floor(i / 2) * 268;
  const size = plan.height < 0.01 ? plan.height * 1000 + ' mm' :
    plan.height < 1 ? Math.round(plan.height * 100) + ' cm' : plan.height + ' m';
  sheet.rect(x, y, 744, 1, '#334254');
  label(String(i + 1).padStart(2, '0'), x, y + 26, 16, '#7ad9c9');
  label(id[0].toUpperCase() + id.slice(1), x + 36, y + 25, 22, '#eef4fc');
  label(mesh.length + ' pieces   ·   ' + size + ' high', x + 744, y + 26, 16, '#a7bbcf', true);
  const [face, oblique, elevation] = angles[id], seen = new Set();
  const views = [draw(sceneFor(mesh, face, 0), x, y + 47, seen),
    draw(sceneFor(mesh, oblique, elevation), x + 380, y + 47, seen)];
  const data = meshBuffers(mesh);
  const glb = editable => hash(encodeGlb(data, 'Model', undefined, { editable }));
  rows.push({ id, views, seen: seen.size, missing: mesh.filter(p => !seen.has(p.key)).map(p => p.key),
    glb: { standard: glb(false), editable: glb(true) } });
}
const bytes = png(sheet);
writeFileSync(output, bytes, { flag: 'wx' });
console.log(JSON.stringify({ sha256: hash(bytes), grid, rows }, null, 2));
