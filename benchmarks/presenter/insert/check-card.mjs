// Run at the Riffglass root. Optionally inspect every decoded delivery frame.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [project, pictures, ...extra] = process.argv.slice(2);
if (!project || extra.length) throw Error('Pass an EndCard project and optionally its native PNG folder.');
const { openProject } = await import(pathToFileURL(resolve('src/api.mjs')));
const film = openProject(resolve(project)).film('EndCard');
assert.deepEqual([film.frames, film.fps, film.seconds], [63, 24, 63 / 24]);
const sound = film.sound(48000);
for (const lane of [sound.left, sound.right]) {
  assert.equal(lane.length, 126000);
  assert.ok(lane.every(value => value === 0), 'Expected silence throughout.');
}

function track(subject, margin, part, range) {
  const result = film.framing({ size: '1080x1920', subject, part, margin, range });
  assert.equal(result.samples.length, range ? range[1] - range[0] : film.frames);
  const failed = result.samples.find(row => row.flags.length);
  assert.equal(result.flagged, 0, JSON.stringify(failed));
  return result.samples.map(row => row.subject.extent.rect);
}

// The plaque enters from below. The lettering above the cap stays clear.
const title = track('signature', 0.08);
const cap = track('flacon', 0.08, 'stopper');
assert.equal(new Set(cap.map(rect => rect.join(','))).size, film.frames, 'Repeated cap framing');
for (let i = 0; i < cap.length; i++) {
  assert.ok(title[i][3] + 0.04 < cap[i][1], 'Signature too close to the stopper at frame ' + i);
}
const width = bounds => bounds[2] - bounds[0];
assert.ok(width(cap[0]) > 1.45 * width(cap.at(-1)), 'Expected the camera to pull away');
track('flacon', 0.055, 'label/paper', [47, 63]);
console.log('EndCard has 63 silent frames with clear lettering above the cap and a full plaque at the end.');

if (pictures) {
  // Receipt verification pins the recipe. Check visible pixels separately
  // so two identical images with different file metadata still fail.
  const { pngPixels } = await import(pathToFileURL(resolve('src/png-input.mjs')));
  const seen = new Set();
  for (let i = 0; i < film.frames; i++) {
    const file = resolve(pictures, String(i).padStart(4, '0') + '.png');
    const rgba = pngPixels(readFileSync(file), 1080, 1920);
    assert.ok(rgba, 'Expected a 1080×1920 native PNG at ' + file);
    for (let j = 3; j < rgba.length; j += 4) {
      if (rgba[j] !== 255) throw Error('Transparent frame at ' + file);
    }
    const digest = createHash('sha256').update(rgba).digest('hex');
    assert.ok(!seen.has(digest), 'Repeated picture at ' + file);
    seen.add(digest);
  }
  console.log('Checked 63 distinct opaque delivery pictures.');
}
