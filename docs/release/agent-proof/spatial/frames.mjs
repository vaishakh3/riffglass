// Reassemble the five original sample times from the published MP4 files.
// Usage: node frames.mjs /path/to/new-folder (FFmpeg 7 with drawtext).
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const out = process.argv[2];
mkdirSync(out);
const frames = [0, 12, 24, 36, 46], width = 320, height = 180, gap = 4;
const left = 260, top = 130, stride = left + (width + gap) * frames.length;
function sheet(file, title, rows) {
  const h = top + rows.length * (height + gap);
  const rgb = Buffer.alloc(stride * h * 3, Buffer.from([13, 23, 40]));
  const labels = [];
  const label = (x, y, text, size, color = 'eff5fb') => labels.push(
    `drawtext=font='DejaVu Sans':text='${text}':fontsize=${size}:fontcolor=0x${color}:x=${x}:y=${y}`);
  label(26, 22, title, 38);
  label(26, 84, 'DECODED   /   24 FPS', 17, '80dccc');
  frames.forEach((frame, i) => label(left + i * (width + gap) + 12, 84, 'FRAME   ' + frame, 20, '80dccc'));
  for (const [i, [clip, name, tag]] of rows.entries()) {
    const path = fileURLToPath(new URL((clip.startsWith('../') ? '' : 'assets/') + clip + '.mp4', import.meta.url));
    const strip = execFileSync('ffmpeg', ['-v', 'error', '-threads', '1', '-filter_threads', '1',
      '-i', path, '-map', '0:v', '-vf', "select='" + frames.map(n => `eq(n,${n})`).join('+') + "'",
      '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-threads', '1', '-f', 'rawvideo', 'pipe:1']);
    const y = top + i * (height + gap);
    label(26, y + 57, name, 27);
    label(26, y + 102, tag, 20, '94b2d1');
    assert.equal(strip.length, frames.length * height * width * 3);
    for (let j = 0; j < frames.length; j++) for (let k = 0; k < height; k++) {
      const offset = (j * height + k) * width * 3;
      strip.copy(rgb, ((y + k) * stride + left + j * (width + gap)) * 3, offset, offset + width * 3);
    }
  }
  execFileSync('ffmpeg', ['-v', 'error', '-filter_threads', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
    '-s', stride + 'x' + h, '-i', 'pipe:0', '-vf', labels.join(','), '-threads', '1', '-frames:v', '1',
    '-compression_level', '9', '-pred', 'mixed', join(out, file + '.png')], { input: rgb });
}

sheet('transfer', 'Transfer  /  Delivered turntables', [
  ['v1-t1a', 'Lantern', 'v1     T1 A + B'],
  ['t1a', 'Lantern', 'v2     T1 A + B'],
  ['v1-t1e', 'Blue pendant', 'v1     T1 edit'],
  ['t2a', 'Pocket robot', 'v1 + v2     T2 A + B'],
  ['v1-t2e', 'Coral feet', 'v1     T2 edit'],
]);
sheet('regression', 'Earlier tasks  /  Regression checks only', [
  ['h1a', 'Candy', 'v2     H1 A'], ['h1b', 'Candy', 'v2     H1 B'],
  ['h2a', 'Scanner', 'v2     H2 A + B'], ['h2e', 'Blue lens', 'v2     H2 edit'],
  ['h3a', 'Rhythm pad', 'v2     H3 A'], ['h3b', 'Rhythm pad', 'v2     H3 B'],
  ['h4a', 'Satellite', 'v2     H4 A'], ['h4b', 'Satellite', 'v2     H4 B'],
  ['../fixed/buoy', 'Harbor float', 'v2     Pilot'],
  ['../fixed/stool', 'Bench', 'v2     Pilot'], ['../fixed/signal', 'Sign', 'v2     Pilot'],
]);

sheet('repairs', 'Recheck  /  Known prompts after repairs', [
  ['t1a', 'Lantern', 'T1 A + B'],
  ['recheck-t1e', 'Blue pendant', 'T1 edit'],
  ['t2a', 'Pocket robot', 'T2 A + B'],
  ['v1-t2e', 'Coral feet', 'T2 edit'],
  ['recheck-t3a', 'Dispenser', 'T3 A'], ['recheck-t3b', 'Dispenser', 'T3 B'],
  ['recheck-t4a', 'Train', 'T4 A'], ['recheck-t4b', 'Train', 'T4 B'],
]);
