// A fixed reflection probe at the bend. Bracket six directions in the
// offline renderer and pack linear light into an equirectangular RGBE sky.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { graphics } from '../../../../src/artifacts.mjs';
import { decodeStill } from '../../../../src/ingest.mjs';
import { openOfflineBrowser } from '../../../../src/offline-webgl.mjs';
import { core, loadProject } from '../../../../src/project.mjs';
import { skyAsset } from '../../../../src/texture-assets.mjs';

const p = loadProject(fileURLToPath(new URL('../', import.meta.url)));
const scene = core.timeline(p.plan(p.target('BlackwaterCanopy')).value).sample(core.zero);
const { eye } = scene.view;
const size = 512;
const width = 1024, height = width / 2;
const directions = [[1,0,0], [-1,0,0], [0,1,0], [0,-1,0], [0,0,1], [0,0,-1]];
const faces = [];
const stage = await openOfflineBrowser(size, size, process.env.RIFFGLASS_CHROME);
try {
  for (const dir of directions) {
    const view = { ...scene.view, target: eye.map((x, i) => x + dir[i]) };
    const values = new Float32Array(size * size * 3);
    // At each texel keep the longest exposure without channel clipping.
    for (const exposure of [1 / 128, 1 / 8, 2]) {
      const light = { ...scene.light, tone: 'none', bloom: undefined, exposure };
      const [png] = await stage.render([{ ...scene, view, light }]);
      const { pixels } = decodeStill(png, size);
      for (let i = 0, j = 0; i < pixels.length; i += 4, j += 3) {
        if (exposure > 1 / 128 && Math.max(pixels[i], pixels[i+1], pixels[i+2]) >= 253) continue;
        for (let k = 0; k < 3; k++) values[j+k] = graphics.linear[pixels[i+k]] / exposure;
      }
    }
    faces.push({ ...graphics.cameraBasis(view), values });
  }
} finally { await stage.close(); }

const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const clamp = x => Math.min(size - 1, Math.max(0, Math.floor(x)));
const pixels = Buffer.alloc(width * height * 4);
for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
  const radiance = [0, 0, 0];
  for (const dy of [0.25, 0.75]) for (const dx of [0.25, 0.75]) {
    const yaw = ((col + dx) / width - 0.5) * 2 * Math.PI;
    const pitch = (0.5 - (row + dy) / height) * Math.PI;
    const ray = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
    const face = faces.reduce((a, b) => dot(a.forward, ray) > dot(b.forward, ray) ? a : b);
    const depth = dot(face.forward, ray);
    const x = clamp((1 + dot(face.right, ray) / depth) * size / 2);
    const y = clamp((1 - dot(face.up, ray) / depth) * size / 2);
    for (let k = 0; k < 3; k++) radiance[k] += face.values[(size*y+x)*3+k] / 4;
  }
  const high = Math.max(...radiance);
  if (!Number.isFinite(high)) throw new Error('Invalid probe sample');
  if (high < 1e-32) continue;
  const exponent = Math.floor(Math.log2(high)) + 1;
  const at = (width * row + col) * 4;
  for (let k = 0; k < 3; k++) pixels[at+k] = Math.floor(radiance[k] * 2 ** (8 - exponent));
  pixels[at+3] = 128 + exponent;
}
const header = Buffer.from('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ' + height + ' +X ' + width + '\n');
const hdr = Buffer.concat([header, pixels]);
if (skyAsset(hdr).rgbe !== pixels.toString('base64')) throw new Error('Probe did not round-trip');
writeFileSync(new URL('canopy.hdr', import.meta.url), hdr);
console.log(stage.profile);
