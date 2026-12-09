// Measures how far Riffglass's frame is from Three.js's webgl_gpgpu_water frame at 1280 × 720, with the ducks off and the water left to calm:
// the pool, its border, the camera, the sun, the photographed sky and the tone curve of the Three.js example, written in Riffglass.
// node benchmarks/water-difference.mjs blouberg_sunrise_2_1k.hdr out/, with RIFFGLASS_CHROME set, ffmpeg on the path and the network for threejs.org;
// the sky file comes from three.js/examples/textures/equirectangular. Writes three.png, matched.png and difference.json.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, '../bin/riffglass.mjs');
const [sky, out] = [resolve(process.argv[2]), resolve(process.argv[3])];
// With a last word `drops`, the water moves: three drops fall in both, at the same places and times, and the frame is the one 26 steps (at 30 a second) on.
// Three.js presses its pointer into its water for four steps at each; Riffglass lays a splash() as long on stepped() water of 128 cells stepped by the "plain" rule,
// Three.js's own, at the speed and calming that make its step and loss Three.js's. The splash is twice as strong as the pointer: Three.js draws its slopes twice as steep as its heights are.
// Stepped apart from the page, one drop's heights agree with Three.js's to a hundredth of its height before that doubling.
// With `ducks duck.glb` instead (three.js/examples/models/gltf/duck.glb, Draco-compressed as it is), six of Three.js's ducks ride the same water in both, stood at the same places as the first drop falls.
// Three.js pulls each duck down the water's slope by 0.01 a step, reads that slope twice as steep as it is, and keeps 0.998 of its speed:
// 36 a second squared and 6% lost a second, which floating()'s drift is. It turns a duck 0.017 of the way to its heading a step, 0.514 a second.
// RIFFGLASS_DUCKS=file writes where Three.js's ducks stand and how they are turned in its frame. With the leftovers of Three.js's starting noise
// kept from turning them (see three-water.mjs), the two ducks the rings have reached are turned -0.9 and 8.0 degrees there and -1.0 and 6.7 here.
const ducks = process.argv[4] === 'ducks' && [{ x: 1.5, z: 1.2 }, { x: 0.3, z: -1.5 }, { x: -0.5, z: -0.4 }, { x: 1.9, z: -1.4 }, { x: -1.6, z: 1.7 }, { x: 0.9, z: 0.4 }];
const moving = process.argv[4] === 'drops' || !!ducks;
const drops = [{ x: -1, z: 0.5, from: 0, steps: 4 }, { x: 1.2, z: -0.3, from: 8, steps: 4 }, { x: 0.2, z: 1.4, from: 16, steps: 4 }];
const stop = 26;
const [width, height] = [1280, 720];
mkdirSync(out, { recursive: true });
// Three.js reads the sky's middle toward +x and Riffglass toward -z, so the scene stands a quarter turn round: Three.js's (x, y, z) is (z, y, -x) here.
// Its sun of 4 is 4/π here, its water (metalness 0.9, roughness 0, opacity 0.8) and border (a ring of four round bars) are as there.
// Its sky lights at 1.25 and is shown at 1, as here.
const source = `input sky: Texture = skyFile("sky.hdr")
${ducks ? 'input duck: Mesh = meshFile("duck.glb")\n' : ''}const water = sheet(6m, 6m, ${moving ? process.env.SEG ?? '128, 128' : '8, 8'}).paint("#9bd2ec").material(0.9, 0.0).opacity(0.8)${moving ? `.stepped([${drops.map(({ x, z, from, steps }) => `splash(point3(${z}m, 0m, ${-x}m), ${from / 30}s, 4.8, 0.4m, ${steps / 30}s)`).join(', ')}], 6m, 6m, 0.99437, 0.4593s, 128, "plain")` : ''}
const bar = extrude([point2(0.1000m, 0.0000m), point2(0.0866m, 0.0500m), point2(0.0500m, 0.0866m), point2(0.0000m, 0.1000m), point2(-0.0500m, 0.0866m), point2(-0.0866m, 0.0500m), point2(-0.1000m, 0.0000m), point2(-0.0866m, -0.0500m), point2(-0.0500m, -0.0866m), point2(-0.0000m, -0.1000m), point2(0.0500m, -0.0866m), point2(0.0866m, -0.0500m)], 5.94m).smooth().paint("#908877").material(0.0, 0.2)
const view = perspective(point3(4m, 2m, 0m), point3(0m, 0m, 0m), 75deg)
const pool = object3d("water", water, at = point3(0m, 0m, 0m))
const stage = scene3d([
    pool,${ducks ? ducks.map(({ x, z }, index) => `\n    object3d("duck${index}", duck, at = point3(${z}m, 0m, ${-x}m), yaw = 90deg).floating(pool, 1, 36, 0.514),`).join('') : ''}
    object3d("n", bar, at = point3(-2.97m, 0m, 0m)),
    object3d("s", bar, at = point3(2.97m, 0m, 0m)),
    object3d("w", bar, at = point3(0m, 0m, -2.97m), yaw = 90deg),
    object3d("e", bar, at = point3(0m, 0m, 2.97m), yaw = 90deg)
], view)
    .lit(point3(1.4m, 2.6m, 1m), "#ffffff", 1.2732, "#ffffff", 1)
    .withSkyImage(sky, 1.25, true, 0.3, 1)
    .graded(0.5, "aces")
video Pool { sequence [sceneShot(stage, duration = 1s)] }
export Pool to "pool.mp4" at 30fps
`;
const reference = join(out, 'three.png');
execFileSync(process.execPath, [join(here, 'three-water.mjs'), reference, ...(moving ? ['drops', JSON.stringify(drops), String(stop), ...(ducks ? [JSON.stringify(ducks)] : [])] : ['still'])], { stdio: 'inherit' });
const matched = join(out, 'matched.png');
const root = mkdtempSync(join(tmpdir(), 'riffglass-water-difference-'));
try {
  execFileSync(process.execPath, [cli, 'init', root, '--template', 'motion']);
  cpSync(sky, join(root, 'sky.hdr'));
  if (ducks) cpSync(resolve(process.argv[5]), join(root, 'duck.glb'));
  writeFileSync(join(root, 'main.rg'), source);
  execFileSync(process.execPath, [cli, 'render', 'Pool', '--renderer', 'webgl', '--chrome', process.env.RIFFGLASS_CHROME, '--size', `${width}x${height}`, '--frame', String(moving ? stop : 0), '--png-only'], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
  const frames = join(root, 'build/_frames');
  cpSync(readdirSync(frames).map(folder => join(frames, folder, `frame-${String(moving ? stop : 0).padStart(6, '0')}.png`)).find(file => existsSync(file)), matched);
} finally {
  rmSync(root, { recursive: true, force: true });
}
const pixels = file => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: width * height * 4 });
const [first, second] = [pixels(reference), pixels(matched)];
// Water is where Three.js's frame is bluer than it is red; the rest is the border and the sky behind.
const sums = { frame: [0, 0], water: [0, 0] };
for (let at = 0; at < width * height * 3; at += 3) {
  const apart = Math.abs(first[at] - second[at]) + Math.abs(first[at + 1] - second[at + 1]) + Math.abs(first[at + 2] - second[at + 2]);
  for (const part of first[at + 2] > first[at] + 12 ? ['frame', 'water'] : ['frame']) {
    sums[part][0] += apart;
    sums[part][1] += 3;
  }
}
const round = value => Math.round(value * 10) / 10;
const result = { size: [width, height], unit: 'mean absolute difference in 8-bit code values', frame: round(sums.frame[0] / sums.frame[1]), water: round(sums.water[0] / sums.water[1]), waterPixels: sums.water[1] / 3 };
writeFileSync(join(out, 'difference.json'), `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
