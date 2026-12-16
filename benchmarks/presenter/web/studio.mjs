// Attach a locally produced Cycles delivery to an unchanged pack.mjs site.
// Use trusted, idle project/render directories. Checksums are not signatures.
import { createHash } from 'node:crypto';
import { constants, copyFileSync, linkSync, lstatSync, mkdtempSync, readFileSync, readdirSync,
  realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { version } from '../../../src/api.mjs';
import { fileMetadata } from '../../../src/file-metadata.mjs';
import { verifyCycles } from '../cycles/encode.mjs';
import { pack } from './pack.mjs';
import { portrait } from './profile.mjs';

const filename = 'studio.mp4';
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const exists = file => lstatSync(file, { throwIfNoEntry: false }) !== undefined;

function directory(path) {
  if (!lstatSync(path).isDirectory()) throw Error('Expected a directory, not a link: ' + path);
}

function regular(path, limit = Infinity) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > limit) throw Error('Expected a bounded regular file: ' + path);
  return stat.size;
}

function text(file) {
  regular(file, 1024 * 1024);
  return readFileSync(file, 'utf8');
}

function metadata(file, expected) {
  const size = regular(file);
  if (expected !== undefined && size !== expected) return;
  if (size > 262144) return fileMetadata(file, size);
  return { size, sha256: createHash('sha256').update(readFileSync(file)).digest('hex') };
}

function checked(file, digest, size) {
  if (!sha(digest) || metadata(file, size)?.sha256 !== digest) throw Error('Checksum mismatch: ' + file);
}

function readDelivery(folder, config) {
  const build = join(folder, 'build');
  directory(build);
  const path = join(build, 'cycles.video.manifest.json');
  const original = text(path);
  const { format, toolchain, target, profile, outputs } = JSON.parse(original);
  const { count, fps } = portrait;
  const { width, height, range, renderer, video, mix, packets } = profile ?? {};
  if (format !== 'riffglass.artifacts/1' || toolchain !== version ||
      target !== 'Mira' || profile?.target !== target || profile.kind !== 'presenter-stream' ||
      renderer?.backend !== 'cycles' || profile.frames !== count || profile.rate !== String(fps) ||
      !isDeepStrictEqual(range, [0, count]) || !Number.isInteger(width) || width < 72 || width > 2160 ||
      width % 18 || height !== width / 9 * 16 || video?.premultiply !== false ||
      video.codec !== 'h264' || video.pixelFormat !== 'yuv420p' || video.range !== 'limited' ||
      video.primaries !== 'bt709' || video.transfer !== 'bt709' || video.matrix !== 'bt709' ||
      mix?.kind !== 'wave-pcm-s16le' || mix.videoAudioCodec !== 'aac-lc' || mix.sampleRate !== 48000 ||
      mix.channels !== 2 || !isDeepStrictEqual(mix.sampleRange, [0, 48000 * count / fps]) ||
      !Array.isArray(packets) || packets.length !== count ||
      !packets.every(p => Number.isInteger(p?.bytes) && p.bytes >= 57 && p.bytes <= 67108864 && !p.poster) ||
      !isDeepStrictEqual(Object.keys(outputs ?? {}).sort(), ['cycles.mp4', 'cycles.wav'])) {
    throw Error('Expected a complete Cycles presenter delivery from cycles/encode.mjs.');
  }
  for (const name of ['cycles.mp4', 'cycles.wav']) {
    if (!sha(outputs[name]?.sha256) || !Number.isSafeInteger(outputs[name].size) || outputs[name].size <= 0) {
      throw Error('Invalid delivery manifest entry for ' + name);
    }
    regular(join(build, name));
  }
  if (outputs['cycles.wav'].sha256 !== config.wavSha256) throw Error('The packed soundtrack differs from this delivery.');
  return { path, original, width, height, movie: outputs['cycles.mp4'] };
}

// Reproduce the packed performance including the voice, labels, SDK plan
// fingerprint and player code. A recomputed hash in config.json alone would
// allow an unrelated live stream or stale player to pass verification.
function expectedSite(project, config) {
  const scratch = mkdtempSync(join(tmpdir(), 'presenter-pack-'));
  const expected = join(scratch, 'site');
  try {
    pack(project, expected);
    const { proxy, proxySha256, ...live } = config;
    if (!isDeepStrictEqual(live, JSON.parse(text(join(expected, 'config.json'))))) {
      throw Error('Packed config, live take or fingerprint differs from the project. Repack with pack.mjs.');
    }
    const files = [];
    for (const name of readdirSync(expected, { recursive: true })) {
      if (name === 'config.json') continue;
      const path = join(expected, name);
      files.push({ name, info: lstatSync(path).isDirectory() ? null : metadata(path) });
    }
    if (Object.hasOwn(config, 'proxy') || Object.hasOwn(config, 'proxySha256')) {
      if (proxy !== 'native.mp4' || !sha(proxySha256)) throw Error('Invalid native attachment.');
      files.push({ name: proxy, info: { sha256: proxySha256 } });
    }
    return files;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export async function attachStudio(root, project, frames, delivery) {
  const site = resolve(root);
  directory(site);
  const path = join(site, 'config.json'), destination = join(site, filename);
  const original = text(path), config = JSON.parse(original);
  if (Object.hasOwn(config, 'studio') || exists(destination)) throw Error('A studio movie is already attached.');
  const archive = readDelivery(delivery, config);
  directory(project);
  directory(frames);
  directory(join(frames, '.frames'));
  const files = expectedSite(project, config);
  globalThis.gc?.();
  function unchanged() {
    directory(site);
    for (const { name, info } of files) if (!info) directory(join(site, name));
    for (const { name, info } of files) if (info) checked(join(site, name), info.sha256, info.size);
    if (text(archive.path) !== archive.original || text(path) !== original) {
      throw Error('The delivery or site changed during verification.');
    }
  }
  unchanged();
  const { width, height, movie } = archive;
  const { output, verification } = await verifyCycles(project, frames, delivery, width);
  if (verification.sha256 !== movie.sha256) throw Error('The verified movie differs from the delivery manifest.');
  const studio = { src: filename, sha256: movie.sha256, width, height };
  // Publish only a fully copied movie. A same-directory hard link excludes
  // existing files, even broken symlinks. The config is the final commit.
  directory(site);
  const stage = mkdtempSync(join(site, '.studio-'));
  const copy = join(stage, filename), next = join(stage, 'config.json');
  try {
    copyFileSync(output, copy, constants.COPYFILE_EXCL);
    checked(copy, movie.sha256, movie.size);
    writeFileSync(next, JSON.stringify({ ...config, studio }), { flag: 'wx' });
    unchanged();
    linkSync(copy, destination);
    try {
      renameSync(next, path);
    } catch (error) {
      rmSync(destination, { force: true });
      throw error;
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  return studio;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.length !== 4 || !args.every(Boolean)) {
    throw Error('Use node --expose-gc --max-old-space-size=1768 benchmarks/presenter/web/studio.mjs SITE PROJECT FRAMES DELIVERY');
  }
  console.log(JSON.stringify(await attachStudio(...args), null, 2));
}
