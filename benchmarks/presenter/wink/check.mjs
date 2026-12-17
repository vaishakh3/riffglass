// Exercise named morph selection in a real film. Run after build.py.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openProject } from '../../../src/api.mjs';
import { png } from '../../../src/artifacts.mjs';

const [folder, output] = process.argv.slice(2);
if (!folder || process.argv.length > 4) throw Error('Use node check.mjs WINK_PROJECT [NEW_STILLS]');
const film = openProject(folder).film('Wink');
assert.deepEqual([film.frames, film.fps], [48, 24]);
const width = 320, height = 180;
const render = index => film.frame(index, width, height, { spatial: 2 });
const neutral = render(0);
const samples = new Map([[0, neutral]]);
for (const index of [39, 9, 24, 7]) samples.set(index, render(index));
assert.deepEqual(render(0).pixels, neutral.pixels, 'Frame zero changed after seeking');

// Compare screen halves. A threshold avoids counting tiny changes in interpolated normals.
function changed(index) {
  const count = [0, 0], { pixels } = samples.get(index);
  for (let at = 0; at < pixels.length; at += 4) {
    for (let channel = at; channel < at + 3; channel++) {
      if (Math.abs(pixels[channel] - neutral.pixels[channel]) < 16) continue;
      count[Number((at / 4) % width >= width / 2)]++;
      break;
    }
  }
  return count;
}
const left = changed(9), right = changed(24), both = changed(39), partial = changed(7);
assert.ok(left[0] === 0 && left[1] > 500, 'Expected Mira’s left lid on screen right');
assert.ok(right[1] === 0 && right[0] > 500, 'Expected Mira’s right lid on screen left');
assert.ok(partial[0] === 0 && partial[1] > 50 && partial[1] < left[1], 'Missing partial closure');
// Even the lash and corneal response should match when closing both eyes.
let maxError = 0;
for (let i = 0; i < neutral.pixels.length; i++) {
  const expected = samples.get((i / 4) % width < width / 2 ? 24 : 9);
  maxError = Math.max(maxError, Math.abs(samples.get(39).pixels[i] - expected.pixels[i]));
}
assert.ok(maxError <= 1, 'Closing one eye disturbed the other');
if (output) {
  mkdirSync(output);
  for (const [index, frame] of samples) {
    writeFileSync(join(output, String(index).padStart(4, '0') + '.png'), png(frame), { flag: 'wx' });
  }
}
console.log(JSON.stringify({ width, height, spatial: 2, left, right, both, partial, maxError }));
