// One comparison per underlying design. Copy the five ORIGINAL sampled
// frames 1:1, including failed finals. Missing frames never get substitutes.
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { createGlb } from '../../../../src/glb.mjs';
import { createGraphics } from '../../../../src/graphics.mjs';
import { pngPixels } from '../../../../src/png-input.mjs';

const { raster } = createGraphics();
const { png } = createGlb({ Buffer, deflate: deflateSync });
const frames = [0, 12, 24, 36, 46], w = 320, h = 180;
const left = 254, gap = 6, top = 116;
const width = left + frames.length * (w + gap);
const titles = { t1: 'Lantern', t2: 'Pocket robot', t3: 'Dispenser', t4: 'Train', edits: 'Repaints' };
const mint = '#79dfc4', amber = '#ffb36d', white = '#f0f3ff', grey = '#afc3d4';

export function sheets(reports, samples, read, save, digest) {
  const result = {};
  for (const [key, title] of Object.entries(titles)) {
    const tasks = key === 'edits' ? ['t1e','t2e'] : [key + 'a', key + 'b'];
    const rows = [];
    for (const task of tasks) for (const [model,r] of Object.entries(reports)) {
      for (const mode of ['inventory', 'review']) {
        const c = r.cases.find(x => x.task === task && x.mode === mode);
        const answer = c.attempts.at(-1);
        const status = answer?.stop === 'interrupted' ? 'interrupted' : c.status;
        rows.push({ task, model, mode, status, attempt: c.attempts.length, images: answer?.check.samples ?? [] });
      }
    }
    const path = 'frames/' + key + '.png';
    const height = top + (h + gap) * rows.length;
    const sheet = save ? raster(width, height) : null;
    const original = save ? null : read(path);
    const pixels = sheet?.pixels ?? pngPixels(original, width, height);
    assert.ok(pixels);
    sheet?.rect(0, 0, width, height, '#101928');
    sheet?.text('SPATIAL   /   ' + title, 24, 23, 6, white);
    sheet?.text('FINAL ATTEMPT', 24, 78, 2, mint);
    frames.forEach((n,i) => sheet?.text('FRAME  ' + n, left + (w+gap)*i + 12, 75, 3, mint));
    for (const [i,r] of rows.entries()) {
      const y = top + i * (h + gap);
      const shade = r.status === 'passed' ? mint : r.status === 'failed' ? amber : grey;
      sheet?.rect(0, y, left-gap, h, i < 4 ? '#192738' : '#1d2e45');
      sheet?.rect(0, y, 5, h, shade);
      sheet?.text(r.task + ' / ' + r.model, 24, y+23, 3, white);
      sheet?.text(r.mode, 24, y+60, 3, white);
      sheet?.text(r.status, 24, y+102, 3, shade);
      if (r.attempt) sheet?.text('TURN ' + r.attempt, 24, y+142, 2, grey);
      if (!r.images.length) sheet?.text('NO SAMPLE', left+28, y+80, 3, grey);
      for (const s of r.images) {
        assert.ok(frames.includes(s.frame));
        const x = left + frames.indexOf(s.frame) * (w + gap);
        const tile = pngPixels(Buffer.from(samples[s.sha256], 'base64'), w, h);
        for (let j = 0; j < h; j++) {
          const row = tile.subarray(j*w*4, (j+1)*w*4), start = ((y+j)*width+x)*4;
          if (save) pixels.set(row, start);
          else assert.ok(row.equals(pixels.subarray(start, start+row.length)), 'Sheet differs from final sample.');
        }
      }
    }
    const bytes = original ?? png(sheet);
    if (save) save(path, bytes);
    result[path] = { sha256: digest(bytes), rows: rows.map(({images, ...data}) => data) };
  }
  return result;
}
