// node benchmarks/authoring/placement/views.mjs RUN_DIRECTORY
// Preserve each original tile. Confirm all image hashes before compositing.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { graphics, png } from '../../../src/artifacts.mjs';
import { pngPixels } from '../../../src/png-input.mjs';
import { hash } from '../../../src/project.mjs';

const folder = process.argv[2];
const report = JSON.parse(readFileSync(join(folder, 'report.json')));
const accepted = report.cases.filter(row => row.status === 'accepted' && row.pictures && row.film);
function tile(canvas, row, state, label, input, x, y, width, height) {
  const bytes = readFileSync(join(folder, 'media', row.id, state + '-' + label + '.png'));
  assert.equal(hash(bytes), input.sha256);
  const rgba = pngPixels(bytes, width, height);
  for (let i = 0; i < height; i++) {
    canvas.pixels.set(rgba.subarray(i * width * 4, (i + 1) * width * 4), ((y + i) * canvas.width + x) * 4);
  }
}
const states = ['before', 'after'];
const navy = '#101622', mint = '#6fe6d5', dim = '#a0aec0', paper = '#e8edf4', peach = '#ffb581';
const words = str => str.replaceAll('_', ' ').replaceAll('-', ' ');
const save = (name, image) => writeFileSync(join(folder, name + '.png'), png(image), { flag: 'wx' });

// Two rows per case, all four views or all sampled frames.
for (const kind of ['pictures', 'film']) {
  const [w, h] = kind === 'film' ? report.filmSize : [192, 192];
  const band = h * 2 + 72;
  const page = graphics.raster(108 + w * 4, band * accepted.length + 8);
  page.rect(0, 0, page.width, page.height, navy);
  accepted.forEach((r, row) => {
    const y = row * band + 8;
    page.text(words(r.id), 18, y + 6, 2, paper);
    states.forEach((state, i) => {
      const top = y + 30 + i * (h + 12);
      page.text(state, 16, top + Math.floor(h / 2), 2, i ? mint : dim);
      r[kind].samples.forEach((sample, column) => {
        const x = 80 + column * (w + 4);
        tile(page, r, state, sample.view ?? 'frame-' + sample.frame, sample[state], x, top, w, h);
        const name = sample.view ?? 'F' + sample.frame;
        const flags = sample[state].flags ?? [];
        page.text([name, ...flags].join(' '), x + 4, top + h + 1, 1, flags.length ? peach : dim);
      });
    });
  });
  save(kind, page);
}

// A paired overview in the order of the frozen cases. Choose a side
// that makes the requested relationship easy to see on both assets.
const angle = ['front', 'front', 'front', 'quarter', 'front', 'quarter', 'right', 'quarter'];
const overview = graphics.raster(880, 1004);
overview.rect(0, 0, overview.width, overview.height, navy);
for (let col = 0; col < 2; col++) {
  overview.text('SAVED', 32 + col * 426, 20, 2, dim);
  overview.text('MOVED', 232 + col * 426, 20, 2, mint);
}
accepted.forEach((r, i) => {
  const x = 30 + (i % 2) * 426, y = 48 + Math.floor(i / 2) * 238;
  const sample = r.pictures.samples.find(s => s.view === angle[i]);
  states.forEach((state, j) => {
    tile(overview, r, state, sample.view, sample[state], x + j * 200, y, 192, 192);
  });
  overview.text(words(r.id), x + 2, y + 204, 2, paper);
  overview.text(sample.view, x + 329, y + 207, 1, dim);
});
save('placements', overview);
