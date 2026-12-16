// Run next to pack.mjs. Only trusted local projects and caches are supported.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { openProject, version } from '../../../src/api.mjs';
import { encodeMovie, soundWav, verifyMovie } from './movie.mjs';
import { portrait } from './profile.mjs';

const { width, height, count: frames, fps } = portrait;
const spatial = 2;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const usage = 'node --expose-gc --max-old-space-size=1680 benchmarks/presenter/web/render-proxy.mjs ' +
  'PROJECT NEW_DIRECTORY [--cache DIRECTORY] [--posters 0,23,104]\n' +
  'node benchmarks/presenter/web/render-proxy.mjs --verify DIRECTORY [PROJECT]';

function plan(film) {
  if (film.frames !== frames || film.fps !== fps || film.seconds !== 5) {
    throw Error('Expected the five-second presenter take at 24 fps.');
  }
  const { fingerprint } = film.estimate({ size: width + 'x' + height, spatial });
  if (!/^[a-f0-9]{64}$/.test(fingerprint)) throw Error('Missing project fingerprint.');
  return { backend: 'software', sdk: version, fingerprint, spatial, temporal: 1 };
}

// An optional persistent frame cache. Each entry is a SHA-256 followed by
// its PNG in one atomically installed file. Incomplete entries are never read.
export function cachedFrame(root, frame, draw) {
  const file = join(root, 'frame-' + String(frame).padStart(4, '0') + '.bin');
  if (existsSync(file)) {
    const stat = statSync(file);
    if (stat.isFile() && stat.size > 109 && stat.size < 8 * 1024 * 1024) {
      const entry = readFileSync(file), png = entry.subarray(64);
      if (hash(png) === entry.toString('ascii', 0, 64)) return { png, cached: true };
    }
  }
  const png = draw();
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, Buffer.concat([Buffer.from(hash(png)), png]), { flag: 'wx', flush: true });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
  return { png, cached: false };
}

export async function renderProxy(film, directory, { cache, posters = [], signal, onFrame } = {}) {
  signal?.throwIfAborted();
  const renderer = plan(film);
  const folder = cache && join(resolve(cache), hash(JSON.stringify({ renderer, width, height, fps, frames })));
  if (folder) mkdirSync(folder, { recursive: true });
  const wav = soundWav(film);
  let cached = false, reused = 0;
  const movie = await encodeMovie({
    directory, name: 'native', target: 'Mira', width, height, frames, fps, renderer, wav, posters, signal,
    png(frame) {
      const draw = () => {
        global.gc?.();
        return film.framePng(frame, width, height, { spatial });
      };
      const sample = folder ? cachedFrame(folder, frame, draw) : { png: draw(), cached: false };
      cached = sample.cached;
      if (cached) reused++;
      return sample.png;
    },
    onFrame: row => onFrame?.({ ...row, cached }),
  });
  return { ...movie, renderer, reused };
}

export async function verifyProxy(directory, film, { signal, fingerprint, wavSha256 } = {}) {
  const manifest = resolve(directory, 'build/native.video.manifest.json');
  if (!existsSync(manifest)) throw Error('Missing the native renderer manifest at ' + manifest);
  const archive = readFileSync(manifest, 'utf8');
  const { target, toolchain, profile, outputs } = JSON.parse(archive);
  const { renderer, range, mix } = profile ?? {};
  const full = (span, n) => Array.isArray(span) && span.length === 2 && span[0] === 0 && span[1] === n;
  if (target !== 'Mira' || profile?.target !== target || profile.kind !== 'presenter-stream' ||
      profile.frames !== frames || profile.rate !== String(fps) || !full(range, frames) ||
      profile.width !== width || profile.height !== height || !full(mix?.sampleRange, 48000 * frames / fps) ||
      renderer?.backend !== 'software' || typeof toolchain !== 'string' || renderer.sdk !== toolchain ||
      renderer.spatial !== spatial || renderer.temporal !== 1 || typeof renderer.fingerprint !== 'string' ||
      !/^[a-f0-9]{64}$/.test(renderer.fingerprint)) {
    throw Error('Unexpected native presenter proxy profile.');
  }
  if ((film && plan(film).fingerprint !== renderer.fingerprint) ||
      (fingerprint !== undefined && fingerprint !== renderer.fingerprint)) {
    throw Error('The project fingerprint has changed. Render and pack the same take.');
  }
  if (wavSha256 !== undefined && outputs?.['native.wav']?.sha256 !== wavSha256) {
    throw Error('The native soundtrack differs from the packed take.');
  }
  // The SDK verifies both output hashes and decodes the complete picture
  // and sound tracks, including each presentation time and sample count.
  const movie = await verifyMovie(directory, 'native', { signal });
  if (readFileSync(manifest, 'utf8') !== archive) throw Error('The manifest changed during verification.');
  return { ...movie, renderer };
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    cache: { type: 'string' }, posters: { type: 'string' }, verify: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) return console.log(usage);
  const [first, second] = positionals;
  const open = path => openProject(resolve(path)).film('Mira');
  const cancel = new AbortController();
  const stop = () => cancel.abort(new Error('Presenter render interrupted.'));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const { signal } = cancel;
    if (values.verify) {
      if (!first || positionals.length > 2 || values.posters !== undefined || values.cache !== undefined) throw Error(usage);
      return console.log(JSON.stringify(await verifyProxy(first, second && open(second), { signal }), null, 2));
    }
    if (!first || !second || positionals.length !== 2 || values.cache === '') throw Error(usage);
    const posters = values.posters?.split(',').map(text => {
      if (!/^\d+$/.test(text) || Number(text) >= frames) throw Error('Choose poster frames 0 through 119.');
      return Number(text);
    });
    if (existsSync(second)) throw Error('Choose a new output directory.');
    const result = await renderProxy(open(first), second, {
      posters, cache: values.cache, signal, onFrame: row => console.error(JSON.stringify(row)),
    });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error([error.message, ...(error.notes ?? [])].join('\n'));
    process.exitCode = 1;
  });
}
