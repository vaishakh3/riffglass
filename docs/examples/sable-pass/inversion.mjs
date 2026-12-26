// Inversion. Each setup has its own exposure budget. Conform the original
// Riffglass PNGs once, including both cuts inside the recorded stage take.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openProject, verifyFilm } from '../../../src/api.mjs';
import { ingest } from '../../../src/ingest.mjs';
import { develop } from './blackwater-assets/print.mjs';
import { pngPixels } from '../../../src/png-input.mjs';

export const setups = [
  { name: 'BlackwaterRS', samples: 8, shots: [['approach', 90], ['pursuit', 216]] },
  { name: 'BlackwaterContact', samples: 8, shots: [['contact', 120]] },
  { name: 'Bead', samples: 1, shots: [['bead', 180]] }, // Twelve lens samples per pose.
  { name: 'BlackwaterRoll', samples: 6, shots: [['inversion', 150]] },
  { name: 'Tempest', samples: 6, shots: [['storm-approach', 219], ['storm-exit', 141]] },
];

const root = import.meta.dirname;
const fps = 60, width = 1920, height = 1080;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const frameFile = index => 'frame-' + String(index).padStart(6, '0') + '.png';
const writeJson = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n');

async function shoot() {
  const cli = join(root, '../../../bin/riffglass.mjs');
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args,
    '--project', root, '--json'], { encoding: 'utf8' }));
  const take = run('capture', 'TempestRun', '--input', 'tempest-drive.json', '--out', 'takes/tempest.take', '--compact');
  const replay = run('replay', 'TempestRun', take.replay);
  assert.equal(replay.ticks, take.ticks);
  const files = [];
  for (const { name, samples } of setups) {
    console.error('Rendering', name);
    const delivery = await openProject(root).film(name).deliverBrowser({
      renderer: 'webgl', preset: '1080p', temporal: samples, chrome: process.env.RIFFGLASS_CHROME,
    });
    files.push(join(root, delivery.manifest));
  }
  return files;
}

// Read existing work only from full, checked deliveries. The sequence digest
// binds order and exact PNG bytes. Recheck each PNG when the encoder asks for it.
export function readSetup(manifestPath, setup) {
  const { fingerprint, profile } = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const { name, shots, samples } = setup;
  const count = shots.reduce((sum, [, n]) => sum + n, 0);
  assert.equal(profile.target, name);
  assert.deepEqual([profile.width, profile.height, profile.rate, profile.frames],
    [width, height, String(fps), count], name);
  assert.ok(!profile.range && !profile.shot);
  assert.equal(profile.renderer.backend, 'webgl2');
  assert.equal(profile.quality.temporal, samples);
  assert.match(profile.sequence, /^build\/_frames\/[0-9a-f]{24}$/);
  const base = resolve(manifestPath, '../../..', profile.sequence);
  const files = Array.from({ length: count }, (_, i) => join(base, frameFile(i)));
  const sums = files.map(file => readFileSync(file + '.sha256', 'utf8').trim());
  assert.equal(sha(sums.join('')), profile.frameDigest, name + ' checkpoint order changed');
  return {
    receipt: { name, fingerprint, count, samples, frameDigest: profile.frameDigest, shots },
    frame(i) {
      const bytes = readFileSync(files[i]);
      assert.equal(sha(bytes), sums[i], 'Changed ' + name + ' picture ' + i);
      return bytes;
    },
  };
}

// Fade the last half second with a smooth optical attenuation in linear light.
function fadeOut(pixels, remaining) {
  if (remaining >= 30) return;
  const t = remaining / 30;
  const amount = t * t * (3 - 2 * t);
  const ramp = Uint8ClampedArray.from({ length: 256 }, (_, i) => {
    const s = i / 255;
    const v = amount * (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
    return 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  });
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = ramp[pixels[i]];
    pixels[i + 1] = ramp[pixels[i + 1]];
    pixels[i + 2] = ramp[pixels[i + 2]];
  }
}

// A compact storyboard opens in Studio without loading gigabytes of source
// frames. Its exact same Riffglass timeline drives the full-resolution conform.
export function storyboard(folder, sources) {
  mkdirSync(folder, { recursive: true });
  for (const name of ['riffglass.json', 'riffglass.lock.json']) copyFileSync(join(root, name), join(folder, name));
  const wav = 'location.wav';
  execFileSync(process.execPath, [join(root, 'blackwater-assets/foley.mjs'), join(folder, wav)]);
  const audio = ingest(folder, wav);
  const inputs = ['input locationSound: Media = mediaFile("' + audio.output + '")'];
  const clips = [], shots = [];
  let first = 0;
  for (const setup of sources) {
    let offset = 0;
    for (const [name, count] of setup.receipt.shots) {
      const input = 'view' + shots.length;
      const still = name + '.png';
      writeFileSync(join(folder, still), setup.frame(offset));
      const media = ingest(folder, still);
      inputs.push('input ' + input + ': Media = mediaFile("' + media.output + '")');
      clips.push('still(' + input + ', duration = seconds(' + count + ', 60fps)).shot("' + name + '")');
      shots.push({ name, start: first, end: first + count, offset, setup });
      first += count;
      offset += count;
    }
  }
  assert.equal(audio.samples, first * 48000 / fps);
  const source = inputs.join('\n') + '\n\nvideo Inversion {\n    let pictures = compose([\n        ' +
    clips.join(',\n        ') + '\n    ])\n    sequence [pictures.narrate(locationSound, at = 0s)]\n}\n' +
    'export Inversion to "film/inversion.mp4" at 60fps\n';
  writeFileSync(join(folder, 'main.rg'), source);
  const film = openProject(folder).film('Inversion');
  assert.equal(film.frames, first);
  assert.equal(film.fps, fps);
  return { film, shots, soundDigest: audio.sha256 };
}

export async function conform(files, folder = join(root, 'build/inversion')) {
  assert.equal(files.length, setups.length, 'Supply one manifest per setup in edit order');
  const sources = files.map((file, i) => readSetup(file, setups[i]));
  const { film, shots, soundDigest } = storyboard(folder, sources);
  // Invalidate the delivery cache when either the grade or the edit changes.
  const gradeDigest = sha(readFileSync(join(root, 'blackwater-assets/print.mjs')));
  const editDigest = sha(readFileSync(import.meta.filename));
  const plan = { version: 1, editDigest, gradeDigest, fps, width, height, frames: film.frames, soundDigest,
    sources: sources.map(s => s.receipt), fadeFrames: 30 };
  writeJson(join(folder, 'edit.json'), plan);
  const result = await film.deliverWith({
    key: 'inversion/' + sha(JSON.stringify(plan)), size: width + 'x' + height,
    frame({ index }) {
      const shot = shots.find(s => index < s.end);
      const source = shot.setup.frame(shot.offset + index - shot.start);
      const pixels = pngPixels(source, width, height);
      assert.ok(pixels, 'Unreadable source at frame ' + index);
      develop(pixels, width, height, shot.name);
      fadeOut(pixels, film.frames - 1 - index);
      return { width, height, pixels };
    },
  });
  const verification = await verifyFilm(folder, result.manifest, { compare: true });
  assert.deepEqual(verification.warnings, []);
  assert.equal(verification.video.frames, film.frames);
  assert.equal(verification.audio.samples, 892800);
  assert.ok(verification.comparison.digestInManifest);
  writeJson(join(folder, 'verified.json'), verification);
  return { movie: join(folder, result.output), mix: join(folder, result.audio),
    manifest: join(folder, result.manifest), sha256: verification.sha256 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const paths = process.argv.slice(2);
  if (paths.length && paths.length !== setups.length) {
    throw Error('Use no arguments to render from source, or pass manifests for ' + setups.map(s => s.name).join(', '));
  }
  console.log(JSON.stringify(await conform(paths.length ? paths : await shoot()), null, 2));
}
