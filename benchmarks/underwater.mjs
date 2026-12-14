// Compare one sample per pixel to a linear-light box reconstruction of
// the exact same light field without footprint filtering. The camera,
// geometry, exposure and background stay fixed for all three renders.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { compile } from '../src/compiler.mjs';
import { core, hash } from '../src/project.mjs';
import { graphics, png } from '../src/artifacts.mjs';
import { createUnderwater } from '../src/underwater.mjs';
import { createGraphics } from '../src/graphics.mjs';
import { pictureDifference } from './picture-difference.mjs';

const folder = resolve(process.argv[2] ?? 'build/underwater');
mkdirSync(folder, { recursive: true });
const width = 240, height = 135, factor = 8;
const source = `const basin = object3d("sand", sheet(640m, 640m, 4, 4).paint("#e4c69f"), point3(0m, -2m, 0m))
const view = perspective(point3(1m, 1.5m, 0m), point3(0m, -2m, -7.5m), 40deg)
const sea = scene3d([basin], view, "#03516b")
    .lit(point3(1m, 4m, 2m), "#ffefdd", 2.1, "#7abaca", 0.3)
    .underwater(5m, 25m, "#03516b", 1.2, 0.75, 5m)
    .graded(0.76, "aces")
`;
const { declarations } = compile('main.rg', () => source);
const sea = core.createEvaluator(JSON.parse(JSON.stringify([...declarations]))).evaluate('main.rg#sea');
const water = createUnderwater();
const pointSample = createGraphics(undefined, undefined, undefined, undefined, {
  prepare(...args) {
    const { sight, sunlight } = water.prepare(...args);
    return { sight, sunlight: (energy, p) => sunlight(energy, p, 0) };
  },
});

function render(engine, scene, scale) {
  const surface = engine.raster(width * scale, height * scale);
  engine.draw(surface, scene);
  if (scale === 1) return surface;
  const result = engine.raster(width, height);
  const { linear, srgb } = engine;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = (y * width + x) * 4;
    for (let i = 0; i < 3; i++) {
      let sum = 0;
      for (let v = 0; v < scale; v++) {
        let src = ((y * scale + v) * width + x) * scale * 4 + i;
        for (let u = 0; u < scale; u++, src += 4) sum += linear[surface.pixels[src]];
      }
      result.pixels[at + i] = Math.round(srgb(sum / (scale * scale)));
    }
    result.pixels[at + 3] = 255;
  }
  return result;
}

const frames = [];
let first;
const motion = {};
function deltaError(now, before, reference, start) {
  let sum = 0;
  for (let i = 0; i < now.length; i++) if (i % 4 !== 3) sum += Math.abs((now[i] - before[i]) - (reference[i] - start[i]));
  return sum / (width * height * 3);
}
for (const time of [0, 0.041666667, 0.83, 1.72]) {
  const scene = core.sampleScene(sea, core.decimal(time));
  const reference = render(pointSample, scene, factor);
  const frame = { time, reference: hash(reference.pixels) };
  if (!time) {
    writeFileSync(join(folder, 'reference.png'), png(reference));
    first = { reference: reference.pixels };
  }
  for (const [name, engine] of [['point', pointSample], ['filtered', graphics]]) {
    const image = render(engine, scene, 1);
    frame[name] = { ...pictureDifference(image.pixels, reference.pixels), sha256: hash(image.pixels) };
    if (!time) {
      writeFileSync(join(folder, name + '.png'), png(image));
      first[name] = image.pixels;
    } else if (frames.length === 1) motion[name] = deltaError(image.pixels, first[name], reference.pixels, first.reference);
  }
  frames.push(frame);
  console.log(time, ...[frame.point, frame.filtered].map(f => [f.meanRGB, f.p95MaxRGB, f.shareOver8]));
}
writeFileSync(join(folder, 'underwater.json'), JSON.stringify({
  command: 'node benchmarks/underwater.mjs', node: process.version, source, width, height,
  samplesPerReferencePixel: factor ** 2, frames, motion,
}, null, 2) + '\n');
console.log('Mean signed-change error across the first pair', motion);
assert.ok(motion.filtered < motion.point);
for (const { point, filtered } of frames) assert.ok(filtered.meanRGB < point.meanRGB && filtered.p95MaxRGB < point.p95MaxRGB);
