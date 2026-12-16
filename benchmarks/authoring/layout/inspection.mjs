// Evaluate the exported Model once. Inspection cameras never edit the mesh.
import assert from 'node:assert/strict';
import { composeModel } from 'riffglass';
import { graphics } from '../../../src/artifacts.mjs';
import { compile, reachable } from '../../../src/compiler.mjs';
import { focusPart, inspectCamera } from '../../../src/framing.mjs';
import { dot } from '../../../src/path-sampling.mjs';
import { core } from '../../../src/project.mjs';
import { positionRays } from '../../../src/ray-poses.mjs';
import { filmText } from '../../../src/typography.mjs';

export const grid = [107, 61];
const width = 364, height = 208, spatial = 2, background = '#101822';

export function evaluateModel(plan) {
  const source = composeModel(plan);
  const program = compile('main.rg', () => source);
  const model = program.exports.get('Model').id;
  return core.createEvaluator([...reachable(program, model)]).evaluate(model);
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

export function inspectionSheet() {
  const sheet = graphics.raster(1620, 1168);
  sheet.rect(0, 0, sheet.width, sheet.height, background);
  function label(text, x, y, size, color, end = false) {
    const { tile } = filmText(text, 'label', sheet.width, sheet.height, undefined, color, size, true);
    sheet.composite(tile, end ? x - tile.width + 2 : x - 2, Math.round(y - tile.height / 2), 1);
  }

  function draw(scene, x, y) {
    const rays = positionRays(graphics.faces, true);
    const hits = new Map();
    const check = inspectCamera(scene, 'model', 0, grid, width, height, rays, 0.049, hit => {
      const key = hit.instance.mesh.parts[hit.triangle].key;
      hits.set(key, (hits.get(key) ?? 0) + 1);
    });
    assert.deepEqual(check.flags, []);
    const tile = graphics.raster(width * spatial, height * spatial);
    graphics.draw(tile, scene);
    const frame = graphics.exposure(width, height, spatial);
    frame.add(tile.pixels);
    sheet.composite({ width, height, pixels: frame.resolve() }, x, y, 1);

    // Compare the visible rays with the same piece in isolation. The
    // difference must be explained by other pieces on those exact rays.
    function exposure(key) {
      const { subject } = inspectCamera(scene, 'model', 0, grid, width, height, rays,
        undefined, undefined, focusPart('model', key));
      const { visible, potential, blockers } = subject;
      assert.equal(visible, hits.get(key) ?? 0, key);
      assert(blockers.every(b => b.object === 'model' && b.part && b.part !== key), key);
      assert.equal(potential, visible + blockers.reduce((sum, b) => sum + b.count, 0), key);
      return [visible, potential];
    }
    return { rect: check.subject.extent.rect, hits, exposure };
  }

  function pair({ index, id, mesh, size, poses, wide = false }) {
    const x = 40 + (index % 2) * 796, y = 82 + Math.floor(index / 2) * 268;
    sheet.rect(x, y, wide ? 1540 : 744, 1, wide ? '#885f3b' : '#334254');
    label(String(index + 1).padStart(2, '0'), x, y + 26, 16, wide ? '#ffbf7b' : '#7ad9c9');
    label(id[0].toUpperCase() + id.slice(1).replaceAll('-', ' '), x + 36, y + 25, 22, '#eef4fc');
    label(mesh.length + ' pieces   ·   ' + size + ' high', x + 744, y + 26, 16, '#a7bbcf', true);
    return poses.map(([bearing, elevation], i) => ({
      bearing, elevation, ...draw(sceneFor(mesh, bearing, elevation), x + i * 380, y + 47),
    }));
  }

  return { sheet, label, pair };
}
