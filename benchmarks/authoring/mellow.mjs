// Rebuild the paired product views from the checked source. The studio
// light and floor are photographic staging and do not enter the exported GLB.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openProject } from 'riffglass';
import { graphics, png } from '../../src/artifacts.mjs';
import { applyControlPatch } from '../../src/control-value.mjs';
import { core, hash, loadProject } from '../../src/project.mjs';
import { initializeProject } from '../../src/templates.mjs';
import { filmText } from '../../src/typography.mjs';

const output = process.argv[2];
assert(output?.endsWith('.png'), 'Use node benchmarks/authoring/mellow.mjs new-sheet.png');
const edits = [
  ['tone', 'diameter', '22mm'],
  ['volume', 'diameter', '44mm'],
  ['fader', 'y', 'by', '+24mm'],
  ['cabinet', 'color', '#277880'],
];
const sheet = graphics.raster(1200, 872);
sheet.rect(0, 0, sheet.width, sheet.height, '#f2ecdf');
function label(text, x, y, size, color = '#242923', alignment = 0) {
  const { tile } = filmText(text, 'label', sheet.width, sheet.height, undefined, color, size, true);
  sheet.composite(tile, Math.round(x - tile.width * alignment), Math.round(y - tile.height / 2), 1);
}
label('Mellow', 28, 42, 38);
label('Portable mono amplifier', 196, 46, 19, '#6b5546');
label('Four edits from the part sheet', 1168, 46, 18, '#6b5546', 1);
sheet.rect(32, 80, 1136, 1, '#c9bba7');

function photograph(mesh, detail, spatial = 1) {
  const width = 560, height = detail ? 246 : 416;
  const view = detail
    ? { mode: 'orthographic', target: [0.056, 0.189, 0.011], eye: [0.056, 0.789, 0.03], size: 0.056 }
    : { mode: 'perspective', target: [0, 0.101, 0], eye: [0.328, 0.405, 0.701], size: 21.7 };
  const floor = { kind: 'box', size: [5, 0.01, 5], center: [0, -0.005, 0],
    noShadow: true, color: '#785744', material: { metallic: 0, roughness: 0.89, emissive: '#000000' } };
  const scene = { kind: 'scene3d', view, background: '#59453a',
    objects: [mesh, [floor]].map((m, i) => ({ id: i ? 'floor' : 'mellow', mesh: m, position:[0,0,0], yaw:0, scale:1 })),
    light: { toSun: [-4, 7, 5].map(x => x / Math.sqrt(90)), sun: '#fff1de', sunStrength: 1.36,
      sky: '#d8e8ff', ground: '#d7ac85', skyStrength: 0.53, shadows: detail ? 0.32 : 0.76, shadowMaps: { size: 1024, levels: 2 },
      tone: 'aces', exposure: 0.81,
      fog: { start: 0.94, end: 1.68, color: '#3a2724', space: 'display', falloff: 'smooth' },
      lamps: [{ at: [0.26, 0.355, -0.29], reach: 0.86, strength: 0.155, color: '#ffe5be' }] },
  };
  const tile = graphics.raster(width * spatial, height * spatial);
  graphics.draw(tile, scene);
  if (spatial === 1) return tile;
  const frame = graphics.exposure(width, height, spatial);
  frame.add(tile.pixels);
  return { width, height, pixels: frame.resolve() };
}

function column(root, index) {
  const project = loadProject(root);
  const mesh = project.plan(project.target('Model')).value;
  const field = key => mesh.find(part => part.key === key);
  const x = 32 + 576 * index;
  const color = field('cabinet').color;
  const fader = Math.round(1000 * field('fader').center[1]);
  label(index ? 'Edited' : 'Original', x - 2, 110, 23);
  label('Cabinet ' + color.toUpperCase() + '    ·    Fader at ' + fader + ' mm', x + 562, 112, 16, '#6b5546', 1);
  sheet.composite(photograph(mesh, false, 2), x, 138, 1);
  sheet.composite(photograph(mesh, true, 2), x, 566, 1);
  for (const [name, center] of [['tone', 166], ['volume', 394]]) {
    const diameter = Math.round(1000 * field(name).size[0]);
    label((name === 'tone' ? 'Tone' : 'Volume') + '   Ø ' + diameter + ' mm', x + center, 838, 17, '#493d34', 0.5);
  }
  return { parts: mesh.length, triangles: core.triangleCount(mesh), glb: hash(openProject(root).modelGlb('Model')) };
}

const root = mkdtempSync(join(tmpdir(), 'riffglass-mellow-'));
try {
  initializeProject(root, 'asset');
  const file = join(root, 'main.rg');
  let source = readFileSync(new URL('../../docs/examples/mellow.rg', import.meta.url), 'utf8');
  writeFileSync(file, source);
  const original = column(root, 0);
  for (const part of edits) {
    const sdk = openProject(root);
    const { sheetRevision } = sdk.partSheet('Model');
    const patch = sdk.proposeControl('Model', { sheetRevision, part });
    assert.equal(patch.status, 'proposed');
    assert.equal(patch.expectedSha256, hash(source));
    source = applyControlPatch(source, patch);
    writeFileSync(file, source);
  }
  const edited = column(root, 1);
  const bytes = png(sheet);
  writeFileSync(output, bytes, { flag: 'wx' });
  console.log(JSON.stringify({ edits, original, edited, sha256: hash(bytes) }, null, 2));
} finally {
  rmSync(root, { recursive: true, force: true });
}
