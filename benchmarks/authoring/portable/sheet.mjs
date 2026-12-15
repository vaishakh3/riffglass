// Post-run inspection aid, outside the timed harness. Compose the exact
// same source frame (5, before encoding) from every first-block delivery.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { graphics, png } from '../../../src/artifacts.mjs';
import { decodeStill } from '../../../src/ingest.mjs';
import { filmText } from '../../../src/typography.mjs';
import { designs } from './input.mjs';

const [, , input, output] = process.argv;
assert(input && output, 'Use node sheet.mjs <run directory> <new output.png>');
const rows = designs();
const engines = { riffglass: 'Riffglass', three: 'Three.js', blender: 'Blender' };
const names = { buoy: 'Harbor float', stool: 'Workshop bench', signal: 'Wayfinding sign' };
const sheet = graphics.raster(1188, 1260);
sheet.rect(0, 0, sheet.width, sheet.height, '#090e19');

function label(text, x, y, size, color = '#f5f8fc', centered = false) {
  const { tile } = filmText(text, 'label', sheet.width, sheet.height, undefined, color, size, true);
  sheet.composite(tile, centered ? Math.round(x - tile.width / 2) : x - 2, y, 1);
}

label('FRAME 05', 24, 17, 14, '#9cb4cf');
label('37.5° turn', 24, 38, 16);
for (const [col, engine] of Object.keys(engines).entries()) {
  const x = 188 + col * 328;
  label(engines[engine], x + 160, 19, 24, '#e7eef8', true);
  for (const [row, task] of rows.entries()) {
    for (const [i, variant] of ['initial', 'revised'].entries()) {
      const y = 86 + row * 394 + i * 184;
      if (col === 0) {
        if (!i) {
          sheet.rect(24, y - 12, sheet.width - 48, 1, '#2f394a');
          label(names[task.id], 24, y + 15, 17);
        }
        const color = i ? task.revision.color : task.input.parts.find(p => p.id === task.revision.id).color;
        label(i ? 'After edit' : 'Original', 24, y + 66, 16, '#bbccdc');
        sheet.rect(24, y + 99, 16, 16, color);
        label(color.toUpperCase(), 48, y + 94, 16, '#dbe7f8');
      }
      const path = join(input, ['1', task.id, engine, variant].join('-'), 'frame-05.png');
      const tile = decodeStill(readFileSync(path), 320);
      assert(tile.width === 320 && tile.height === 180);
      sheet.composite(tile, x, y, 1);
    }
  }
}
writeFileSync(output, png(sheet), { flag: 'wx' });
