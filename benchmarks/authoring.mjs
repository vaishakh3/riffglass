// The same small lit scene written by hand twice: as Riffglass source and as a Three.js page. Reports how much
// source each takes and how far apart the two pictures are, so the size figures are known to describe one scene.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { graphics, png } from '../src/artifacts.mjs';
import { core, json, loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const { values } = parseArgs({ options: { chrome: { type: 'string' }, output: { type: 'string' }, image: { type: 'string' } } });
const here = fileURLToPath(new URL('./authoring/', import.meta.url));
const [width, height] = [640, 360];
const sources = { riffglass: readFileSync(join(here, 'scene.rg'), 'utf8'), three: readFileSync(join(here, 'scene.three.html'), 'utf8') };

// Lines that are not blank, characters outside leading indentation, and words: runs of letters and digits, or one sign.
const measure = source => {
  const lines = source.split('\n').map(line => line.trim()).filter(Boolean);
  return { lines: lines.length, characters: lines.join('\n').length, words: lines.join(' ').match(/[A-Za-z_][\w]*|#?[\d.]+\w*|[^\s\w]/g).length };
};

const directory = mkdtempSync(join(tmpdir(), 'riffglass-authoring-'));
let riffglass;
try {
  initializeProject(directory, 'stage');
  writeFileSync(join(directory, 'main.rg'), sources.riffglass);
  const project = loadProject(directory);
  const surface = graphics.raster(width, height);
  graphics.draw(surface, core.timeline(project.plan(project.target('Look')).value).sample(core.decimal(0)));
  riffglass = surface;
} finally {
  rmSync(directory, { recursive: true, force: true });
}

const browser = await chromium.launch({ headless: true, executablePath: values.chrome,
  args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-features=Vulkan'] });
let three;
try {
  const page = await browser.newPage();
  await page.route('http://authoring.test/**', route => {
    const name = new URL(route.request().url()).pathname.slice(1);
    return name === 'scene.three.html' ? route.fulfill({ contentType: 'text/html', body: sources.three })
      : route.fulfill({ contentType: 'text/javascript', body: readFileSync(fileURLToPath(new URL(`../node_modules/three/build/${name}`, import.meta.url))) });
  });
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.goto('http://authoring.test/scene.three.html', { waitUntil: 'load' });
  assert.deepEqual(errors, []);
  // The page draws once and stops, so the picture is read from a screenshot of the canvas.
  const shot = await page.locator('#view').screenshot({ type: 'png' });
  three = await page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    context.drawImage(bitmap, 0, 0);
    return [bitmap.width, bitmap.height, Array.from(context.getImageData(0, 0, bitmap.width, bitmap.height).data)];
  }, [...shot]);
} finally {
  await browser.close();
}
assert.deepEqual(three.slice(0, 2), [width, height]);
let [sum, over8] = [0, 0];
for (let index = 0; index < riffglass.pixels.length; index += 4) {
  let most = 0;
  for (let channel = 0; channel < 3; channel++) {
    const apart = Math.abs(riffglass.pixels[index + channel] - three[2][index + channel]);
    sum += apart;
    most = Math.max(most, apart);
  }
  if (most > 8) over8++;
}
const pixels = width * height;
const report = {
  scene: 'A floor, a crate with a lid, a turned metal post and a glowing cone under a sun with shadows, a sky, a lamp and an ACES curve.',
  source: { riffglass: measure(sources.riffglass), three: measure(sources.three) },
  picture: { width, height, meanAbsoluteChannelError: sum / pixels / 3, shareOver8: over8 / pixels },
};
assert.ok(report.picture.meanAbsoluteChannelError <= 4, `The two sources no longer describe one picture: ${json(report.picture)}`);
if (values.image) {
  const both = graphics.raster(width, height * 2);
  both.pixels.set(riffglass.pixels);
  both.pixels.set(three[2], pixels * 4);
  writeFileSync(resolve(values.image), png(both));
}
if (values.output) writeFileSync(resolve(values.output), json(report));
console.log(json(report));
