// Compare two completed, offline runs made from the same checkout.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodeStill } from '../src/ingest.mjs';
import { pictureDifference } from './picture-difference.mjs';

const roots = process.argv.slice(2);
assert.equal(roots.length, 2, 'Provide WebGL2 and WebGPU route directories in that order.');
const read = file => roots.map(dir => readFileSync(join(dir, file)));
const routes = read('route.json').map(data => JSON.parse(data));
assert.deepEqual(routes.map(r => r.renderer), ['webgl2', 'webgpu']);
assert.deepEqual({ ...routes[0], renderer: 'webgpu' }, routes[1]);

const fullScreen = {};
const pictures = routes[0].game === 'Rimepost'
  ? ['finish', 'tick-40', 'tick-54', 'tick-117', 'tick-126', 'tick-169', 'tick-299', 'tick-385', 'tick-417', 'title']
  : routes[0].game === 'Pelagic'
  ? ['finish', 'tick-7', 'tick-56', 'tick-140', 'tick-203', 'tick-280', 'tick-385', 'title']
  : ['finish', 'tick-117', 'tick-390', 'tick-42', 'tick-91', 'title'];
for (const name of pictures) {
  const file = name + '.png';
  const bytes = read(file);
  const pictures = bytes.map(data => decodeStill(data, 1280));
  for (const image of pictures) assert.equal(image.pixels.length, 1280 * 720 * 4);
  const metrics = pictureDifference(...pictures.map(image => image.pixels));
  const sha256 = bytes.map(data => createHash('sha256').update(data).digest('hex'));
  fullScreen[file] = { ...metrics, sha256 };
}
process.stdout.write(JSON.stringify({ routes, fullScreen }, null, 2) + '\n');
for (const [file, metrics] of Object.entries(fullScreen)) {
  assert.ok(metrics.meanRGB <= 1, file + ' exceeds the mean RGB budget');
}
