// Compare two isolated native software renderers on the same local presenter projects.
// Requires Node 24 and the checkout's installed dependencies. Writes JSONL to stdout.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const self = fileURLToPath(import.meta.url), home = dirname(self);
const sha = data => createHash('sha256').update(data).digest('hex');
const fileSha = path => sha(readFileSync(path));
const emit = record => console.log(JSON.stringify({ time: new Date().toISOString(), ...record }));
const mark = () => ({ wall: process.uptime(), ...process.cpuUsage(), peakKiB: process.resourceUsage().maxRSS });
function span(a, b = mark()) {
  return { wallMs: +((b.wall - a.wall) * 1000).toFixed(3),
    cpuMs: (b.user - a.user + b.system - a.system) / 1000, peakMiB: +(b.peakKiB / 1024).toFixed(2) };
}
const origin = { wall: 0, user: 0, system: 0 };
const arms = ['baseline', 'patch'];
const movie = 'benchmarks/presenter/web/movie.mjs';
const replacements = { baseline: join(home, 'baseline'), patch: join(home, 'checked/src') };
const usage = 'node compare-portraits.mjs [--actors mira,ines] [--frames 19,52,104] [--blocks 2] ' +
  '[--size 432x768] [--projects ../avatar/v24] [--sdk ../../riffglass] [--heap-mib 1680]\n' +
  'Use --frames 19,52,contact for a central closed-lip frame. Test with --size 108x192 --blocks 1.';

function treeSha(root) {
  const rows = [];
  for (const path of readdirSync(root, { recursive: true }).sort()) {
    const file = join(root, path), stat = lstatSync(file);
    if (stat.isDirectory()) continue;
    if (!stat.isFile()) throw Error('Expected a regular file in a trusted snapshot: ' + file);
    rows.push([path, fileSha(file)]);
  }
  return sha(JSON.stringify(rows));
}

// Child cwd is a private snapshot. One import, one project and one film per invocation.
async function measure({ actor, arm, block, frames, width, height }) {
  const id = { actor, arm, block, pid: process.pid };
  const booted = mark(), module = name => pathToFileURL(resolve(arm, 'src', name + '.mjs')).href;
  const { openProject, version } = await import(module('api'));
  const { graphics } = await import(module('artifacts'));
  const { engineDigest } = await import(module('project'));
  const { soundWav } = await import(pathToFileURL(resolve(arm, movie)).href);
  const imported = mark(), project = openProject(resolve('inputs', actor));
  const opened = mark(), film = project.film('Mira'), planned = mark();
  if (film.frames !== 120 || film.fps !== 24 || film.seconds !== 5) throw Error('Expected the 5 s, 24 fps presenter take.');
  // Match render-proxy's preflight and PCM mix. Do not invoke the video encoder or its cache.
  const { fingerprint } = film.estimate({ size: width + 'x' + height, spatial: 2 }), estimated = mark();
  const wav = soundWav(film), ready = mark(), setup = span(origin, ready);
  const wavSha256 = sha(wav), wavKey = resolve('references', actor + '-wav.sha');
  const reference = block === 1 && arm === 'baseline';
  if (reference) writeFileSync(wavKey, wavSha256, { flag: 'wx' });
  else if (readFileSync(wavKey, 'utf8') !== wavSha256) throw Error('PCM mix changed.');
  emit({ type: 'setup', ...id, version, engine: engineDigest('Video'), fingerprint, wavSha256,
    setup, bootstrap: span(origin, booted), import: span(booted, imported), open: span(imported, opened),
    film: span(opened, planned), estimate: span(planned, estimated), mix: span(estimated, ready) });

  // Instrument only the outer boundaries of sampledFrame(). In particular, let draw()
  // encounter lazy meshes in its normal order. Capture the exact byte array passed to png().
  const { exposure, raster, draw } = graphics;
  let stages, last, rgba;
  function end(name) {
    const now = mark();
    stages[name] = span(last, now);
    last = now;
  }
  graphics.exposure = (w, h, spatial) => {
    end('sample');
    if (w !== width || h !== height || spatial !== 2) throw Error('Unexpected exposure.');
    const frame = exposure(w, h, spatial), finish = frame.resolve;
    frame.resolve = (...args) => {
      end('accumulate');
      rgba = finish(...args);
      end('resolve');
      return rgba;
    };
    end('exposureSetup');
    return frame;
  };
  graphics.raster = (...args) => {
    const surface = raster(...args);
    if (surface.width !== 2 * width || surface.height !== 2 * height) throw Error('Unexpected sample grid.');
    end('rasterSetup');
    return surface;
  };
  graphics.draw = (surface, scene, ...args) => {
    if (scene.kind !== 'scene3d' || scene.tracing) throw Error('Expected a rasterized 3D scene.');
    const result = draw(surface, scene, ...args);
    end('draw');
    return result;
  };

  const totals = { wallMs: 0, cpuMs: 0 };
  for (const index of [0, ...frames]) {
    const warmup = index === 0;
    stages = {};
    rgba = undefined;
    const gcStart = mark();
    global.gc();
    const started = last = mark();
    const png = film.framePng(index, width, height, { spatial: 2 });
    end('png');
    const render = span(started, last);
    if (Object.keys(stages).join() !== 'sample,exposureSetup,rasterSetup,draw,accumulate,resolve,png' ||
        rgba?.byteLength !== width * height * 4) throw Error('Renderer stages changed.');
    if (!warmup) for (const key of Object.keys(totals)) totals[key] += render[key];

    // Digesting, byte comparison and reference I/O are outside the draw clock.
    const bytes = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength);
    const key = resolve('references', actor + '-' + index);
    const sha256 = sha(bytes), pngSha256 = sha(png);
    if (reference) {
      writeFileSync(key, bytes, { flag: 'wx' });
      writeFileSync(key + '.sha', pngSha256, { flag: 'wx' });
    } else {
      const expected = readFileSync(key);
      if (!bytes.equals(expected) || pngSha256 !== readFileSync(key + '.sha', 'utf8')) {
        const byte = bytes.findIndex((v, i) => v !== expected[i]);
        emit({ type: 'mismatch', ...id, index, byte, sha256, expected: sha(expected), pngSha256 });
        throw Error('Pixel or PNG mismatch at ' + actor + ' frame ' + index);
      }
    }
    emit({ type: 'frame', ...id, index, warmup, reference, sha256, pngSha256, pngBytes: png.length,
      gc: span(gcStart, started), render, stages, verify: span(last) });
  }
  const result = { type: 'process', ...id, setup, measuredFrames: frames.length, renderSum: totals, all: span(origin) };
  emit(result);
  writeFileSync(3, JSON.stringify(result));
}

function run() {
  const { values } = parseArgs({ options: {
    actors: { type: 'string', default: 'mira,ines' }, frames: { type: 'string', default: '19,52,104' },
    blocks: { type: 'string' }, size: { type: 'string', default: '432x768' },
    projects: { type: 'string' }, sdk: { type: 'string' }, 'heap-mib': { type: 'string', default: '1680' },
    help: { type: 'boolean' },
  } });
  if (values.help) return console.log(usage);
  const actors = values.actors.split(','), ids = values.frames.split(',');
  const smoke = values.size === '108x192', blocks = Number(values.blocks ?? (smoke ? 1 : 2));
  const heap = Number(values['heap-mib']), [width, height] = values.size.split('x').map(Number);
  if ((!smoke && values.size !== '432x768') || !Number.isSafeInteger(blocks) || blocks < (smoke ? 1 : 2) ||
      !Number.isSafeInteger(heap) || heap <= 0 || new Set(actors).size !== actors.length ||
      actors.some(a => !['mira', 'ines'].includes(a)) ||
      ids.some(i => i !== 'contact' && (!/^[1-9]\d*$/.test(i) || Number(i) >= 120))) throw Error(usage);
  const sdk = realpathSync(values.sdk ?? join(home, '../../riffglass'));
  const projects = realpathSync(values.projects ?? join(home, '../avatar/v24'));
  const sources = actors.map(actor => realpathSync(join(projects, actor)));
  if (sources.some(p => p === home || home.startsWith(p + sep))) throw Error('Place this driver outside the projects.');
  const work = mkdtempSync(join(home, '.portrait-study-'));
  try {
    const begin = mark(), engines = {}, scenes = {};
    mkdirSync(join(work, 'references'));
    mkdirSync(join(work, 'inputs'));
    // Copy the common checkout once, then change exactly the two renderer files.
    // Real source paths keep the SDK's own file-based engine fingerprint accurate.
    const base = join(work, 'baseline');
    mkdirSync(base);
    copyFileSync(join(sdk, 'package.json'), join(base, 'package.json'));
    cpSync(join(sdk, 'src'), join(base, 'src'), { recursive: true });
    mkdirSync(dirname(join(base, movie)), { recursive: true });
    copyFileSync(join(sdk, movie), join(base, movie));
    cpSync(base, join(work, 'patch'), { recursive: true });
    for (const arm of arms) {
      const root = join(work, arm), src = join(root, 'src');
      symlinkSync(realpathSync(join(sdk, 'node_modules')), join(root, 'node_modules'), 'dir');
      for (const file of ['graphics.mjs', 'panels.mjs']) {
        const dest = join(src, file);
        if (!lstatSync(dest).isFile()) throw Error('Unexpected SDK source link.');
        copyFileSync(join(replacements[arm], file), dest);
      }
      engines[arm] = { src: treeSha(src), graphics: fileSha(join(src, 'graphics.mjs')), panels: fileSha(join(src, 'panels.mjs')) };
    }
    if (engines.baseline.src === engines.patch.src) throw Error('Both SDK snapshots are identical.');
    for (const [i, actor] of actors.entries()) {
      const src = sources[i], dest = join(work, 'inputs', actor), digest = treeSha(src);
      cpSync(src, dest, { recursive: true });
      if (treeSha(dest) !== digest) throw Error('Project changed during copy.');
      const { closedLipFrames: lips } = JSON.parse(readFileSync(join(dest, 'performance.json'), 'utf8'));
      const contact = lips.find(f => lips.includes(f - 1) && lips.includes(f + 1));
      const frames = ids.map(i => i === 'contact' ? contact : Number(i));
      if (new Set(frames).size !== frames.length || frames.some(f => !Number.isInteger(f) || f < 1 || f >= 120)) throw Error('Choose distinct nonzero frames.');
      scenes[actor] = { directory: src, digest, frames };
    }
    emit({ type: 'plan', node: process.version, platform: process.platform, arch: process.arch,
      driver: fileSha(self), sdk, movie: fileSha(join(base, movie)), engines, scenes, actors,
      blocks, heapMiB: heap, width, height, warmup: 0, spatial: 2,
      temporal: 1, backend: 'software', snapshot: span(begin) });
    let children = 0;
    for (let block = 1; block <= blocks; block++) {
      const order = list => block % 2 ? list : list.toReversed();
      for (const actor of order(actors)) {
        const pair = {};
        for (const arm of order(arms)) {
          const input = { actor, arm, block, frames: scenes[actor].frames, width, height };
          emit({ type: 'start', ...input });
          const started = mark();
          const child = spawnSync(process.execPath, ['--expose-gc', '--max-old-space-size=' + heap, self, '--child', JSON.stringify(input)], {
            cwd: work, stdio: ['ignore', 'inherit', 'inherit', 'pipe'], env: { ...process.env, NODE_OPTIONS: '',
              NODE_DISABLE_COMPILE_CACHE: '1', OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1', TMPDIR: work },
          });
          if (child.error) throw child.error;
          if (child.status !== 0) throw Error(actor + ' ' + arm + ' stopped with ' + (child.signal ?? child.status));
          const row = JSON.parse(child.output[3].toString());
          pair[arm] = { ...row.renderSum, setup: row.setup, all: row.all, launchToExitMs: span(started).wallMs };
          children++;
        }
        emit({ type: 'pair', block, actor, order: order(arms), ...pair,
          cpuRatio: pair.patch.cpuMs / pair.baseline.cpuMs, wallRatio: pair.patch.wallMs / pair.baseline.wallMs });
      }
    }
    for (const actor of actors) if (treeSha(join(work, 'inputs', actor)) !== scenes[actor].digest) throw Error('Input snapshot changed.');
    emit({ type: 'complete', children, measured: children * ids.length, warmups: children,
      exact: true, elapsedMs: span(begin).wallMs });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[2] === '--child') await measure(JSON.parse(process.argv[3]));
else run();
