// Read a completed Solstice print. Keep its original delivery manifest intact.
// This older engine wrote per-frame hashes but had no ordered digest field.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pngPixels } from '../src/png-input.mjs';
import { hash } from '../src/project.mjs';

const [root, manifest] = process.argv.slice(2);
assert.ok(root && manifest, 'Supply the Solstice project directory and its relative video manifest.');
const bytes = readFileSync(join(root, manifest));
const { profile, outputs } = JSON.parse(bytes);
const { width, height, sequence, frames } = profile;
assert.deepEqual([profile.target, width, height, frames], ['Solstice', 1920, 1080, 120]);
assert.match(sequence, /^build\/_frames\/[a-f0-9]{24}$/);
assert.equal(profile.frameDigest, undefined);
assert.equal(profile.video.premultiply, undefined);
const framesSha256 = [];
let opaquePixels = 0;
for (let frame = 0; frame < frames; frame++) {
  const path = join(root, sequence, 'frame-' + String(frame).padStart(6, '0') + '.png');
  const input = readFileSync(path), digest = hash(input);
  assert.equal(digest, readFileSync(path + '.sha256', 'utf8'), 'Checksum for frame ' + frame);
  const pixels = pngPixels(input, width, height);
  assert.equal(pixels?.length, width * height * 4);
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i] === 255) opaquePixels++;
  framesSha256.push(digest);
}
assert.equal(opaquePixels, frames * width * height);
const movie = Object.keys(outputs).find(path => path.endsWith('.mp4'));
assert.equal(hash(readFileSync(join(root, 'build', movie))), outputs[movie].sha256);
console.log(JSON.stringify({
  manifestSha256: hash(bytes), movieSha256: outputs[movie].sha256,
  width, height, opaquePixels, frameDigest: hash(framesSha256.join('')), framesSha256,
}, null, 2));
