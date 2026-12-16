// Run at the Riffglass checkout root. Preview output is sparse and for review only.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [project, out, mode, ...extra] = process.argv.slice(2);
if (!project || extra.length || (out && !['proof', 'fixed', 'long'].includes(mode))) {
  throw Error('Pass PROJECT to check or PROJECT NEW_DIRECTORY proof|fixed|long to check and render.');
}

const { openProject } = await import(pathToFileURL(resolve('src/api.mjs')));
const film = openProject(resolve(project)).film('Insert');
assert.deepEqual([film.frames, film.fps, film.seconds], [199, 24, 199 / 24]);
const audio = film.sound(48000);
for (const channel of [audio.left, audio.right]) {
  assert.equal(channel.length, 398000);
  assert.ok(channel.every(v => v === 0), 'Expected silence throughout.');
}

const view = { subject: 'flacon', size: '1080x1920' };
for (const options of [{ margin: 0.06 }, { part: 'label/paper', margin: 0.2 }]) {
  const result = film.framing({ ...view, ...options });
  assert.equal(result.samples.length, film.frames);
  const failed = result.samples.find(row => row.flags.length);
  assert.equal(result.flagged, 0, JSON.stringify(failed));
  const visible = Math.min(...result.samples.map(row => row.subject.visibility));
  console.log(result.subject, options.part ?? 'body', result.samples.length, 'frames, minimum visibility', visible);
}

if (out) {
  const proof = mode === 'proof';
  const frames = proof ? [0, 55, 119, 198] : Array.from({ length: mode === 'fixed' ? 120 : 199 }, (_, i) => i);
  mkdirSync(out);
  for (const frame of frames) {
    global.gc?.();
    const start = performance.now();
    const png = film.framePng(frame, proof ? 270 : 1080, proof ? 480 : 1920);
    const dest = resolve(out, String(frame).padStart(4, '0') + '.png');
    writeFileSync(dest, png, { flag: 'wx' });
    console.log(JSON.stringify({ frame, elapsedMs: Math.round(performance.now() - start),
      bytes: png.length, rssMiB: Math.round(process.memoryUsage().rss / 1048576) }));
  }
}
