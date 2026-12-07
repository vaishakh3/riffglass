// Measures how far Riffglass's ocean frame is from Three.js's webgl_shaders_ocean frame, one second in at 1280 × 720.
// node benchmarks/ocean-difference.mjs waternormals.jpg out/, with RIFFGLASS_CHROME set and ffmpeg on the path;
// waternormals.jpg comes from three.js/examples/textures. Writes three.png, matched.png, example.png and difference.json.
//   matched: docs/examples/ocean.rg with Three.js's own normal image and a flat sea, as Three.js's water is.
//   example: docs/examples/ocean.rg as it ships, with its made normal image and its waves.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, '../bin/riffglass.mjs');
const [normals, out] = [resolve(process.argv[2]), resolve(process.argv[3])];
const [width, height] = [1280, 720];
mkdirSync(out, { recursive: true });
const node = (...args) => execFileSync(process.execPath, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const source = readFileSync(join(here, '../docs/examples/ocean.rg'), 'utf8');
function riffglass(name, edit) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-ocean-difference-'));
  try {
    node(cli, 'init', root, '--template', 'motion');
    let text = source;
    if (edit) {
      // A texture is at most 512 pixels a side; Three.js's image is 1024.
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', normals, '-vf', 'scale=512:512', join(root, 'normals.png')]);
      const pinned = execFileSync(process.execPath, [cli, 'ingest', 'normals.png'], { cwd: root, encoding: 'utf8' }).match(/media\/objects\/[0-9a-f]+\.rgmedia/)[0];
      text = edit(text, pinned);
      if (text === source) throw new Error('ocean.rg no longer has the lines this benchmark replaces.');
    }
    writeFileSync(join(root, 'main.rg'), text);
    execFileSync(process.execPath, [cli, 'render', 'Ocean', '--renderer', 'webgl', '--chrome', process.env.RIFFGLASS_CHROME, '--size', `${width}x${height}`, '--frame', '30', '--png-only'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
    const frames = join(root, 'build/_frames');
    const made = readdirSync(frames).map(folder => join(frames, folder, 'frame-000030.png')).find(file => existsSync(file));
    cpSync(made, join(out, `${name}.png`));
    return join(out, `${name}.png`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const pixels = file => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: width * height * 4 });
// The mean difference in code values (0 to 255) over rows from `top` down: pixel by pixel, and between the means of
// 16-pixel blocks, which leaves out where single ripples fall and keeps light and color.
function difference(a, b, top = 0) {
  const [first, second] = [pixels(a), pixels(b)];
  let [each, count] = [0, 0];
  const blocks = new Map();
  for (let y = top; y < height; y++) for (let x = 0; x < width; x++) for (let channel = 0; channel < 3; channel++) {
    const at = (y * width + x) * 3 + channel;
    each += Math.abs(first[at] - second[at]);
    count++;
    const block = ((y - top) >> 4) * 4096 + (x >> 4) * 4 + channel;
    blocks.set(block, (blocks.get(block) ?? 0) + first[at] - second[at]);
  }
  let coarse = 0;
  for (const sum of blocks.values()) coarse += Math.abs(sum) / 256;
  const round = value => Math.round(value * 10) / 10;
  return { pixel: round(each / count), block: round(coarse / blocks.size) };
}
// Row 250 is just under the horizon in this view.
const against = (a, b) => ({ frame: difference(a, b), water: difference(a, b, 250) });
const reference = join(out, 'three.png');
node(join(here, 'three-ocean.mjs'), normals, reference);
const matched = riffglass('matched', (text, pinned) => text
  .replace(/^input ripples: Texture = .*$/m, `input ripples: Texture = textureFile("${pinned}")`)
  .replace(/^const sea = water\.waving\(\[[^\]]*\]\)$/m, 'const sea = water'));
const example = riffglass('example');
const result = { size: [width, height], seconds: 1, unit: 'mean absolute difference in 8-bit code values', matched: against(reference, matched), example: against(reference, example) };
writeFileSync(join(out, 'difference.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
