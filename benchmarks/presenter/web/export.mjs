// Export the packed WebGL2 stage without ticking a playback or animation clock.
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual as same, parseArgs } from 'node:util';
import { version } from '../../../src/api.mjs';
import { pngPixels } from '../../../src/png-input.mjs';
import { takeDigest } from '../cycles/take.mjs';
import { encodeMovie, verifyMovie } from './movie.mjs';
import { captionAt, readPack, withFrames } from './offline.mjs';
import { portrait } from './profile.mjs';

const usage = `node benchmarks/presenter/web/export.mjs SITE NEW_DIRECTORY [--width 432] [--no-aa]
  [--frames 21,5,10|all | --posters 5,21] [--probe 5,21] [--project PROJECT] [--swiftshader]
node benchmarks/presenter/web/export.mjs --verify DIRECTORY SITE [--project PROJECT]
  [--width 432] [--no-aa] [--frames 21,5,10|all | --posters 5,21]
Omit --frames to encode all 120 frames and the packed audio. Verification does not open a browser.`;

const { count, fps } = portrait;
const rate = 48000, samples = rate * count / fps;
const all = Array.from({ length: count }, (_, i) => i);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const seal = value => digest(JSON.stringify(value));
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const name = i => String(i).padStart(4, '0') + '.png';
const manifest = 'build/webgl.video.manifest.json';
const schema = 'presenter.webgl2/1';
function need(ok, message) {
  if (!ok) throw Error(message);
}

function read(path, max = 1 << 20) {
  const stat = lstatSync(path);
  need(stat.isFile() && realpathSync(path) === path && stat.size > 0 && stat.size <= max,
    'Unexpected file or size at ' + path);
  return readFileSync(path);
}

function destination(path, ...inputs) {
  const output = resolve(path);
  const base = realpathSync(dirname(output));
  const dest = join(base, basename(output));
  need(!lstatSync(dest, { throwIfNoEntry: false }), 'Choose a new output directory.');
  for (const input of inputs.filter(Boolean)) {
    const rel = relative(realpathSync(input), dest);
    need(isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep), 'Keep exports outside the source folders.');
  }
  return dest;
}

function indices(frames, label, repeat = false) {
  need(Array.isArray(frames) && frames.length > 0 && frames.length <= count &&
    frames.every(i => Number.isInteger(i) && i >= 0 && i < count) &&
    (repeat || new Set(frames).size === frames.length), 'Invalid or repeated ' + label + ' frames. Choose 0 through 119.');
}

function selection({ width, antialias, frames, posters, probe }) {
  if (width !== undefined) need(Number.isInteger(width) && width >= 90 && width <= 1080 && width % 18 === 0,
    'Choose a width from 90 through 1080 in multiples of 18.');
  if (antialias !== undefined) need(typeof antialias === 'boolean', 'Invalid antialiasing choice.');
  need(frames === undefined || posters === undefined, 'Use --posters only for movies.');
  if (frames !== undefined) indices(frames, 'PNG');
  if (posters !== undefined) indices(posters, 'poster');
  if (probe !== undefined) {
    indices(probe, 'probe', true);
    need(probe.every(i => !frames || frames.includes(i)), 'Probe frames must belong to the export.');
  }
}

function archivedSource(source, recorded) {
  // Shared pages are assembled and recompressed before transfer to Chrome.
  // A different zlib can change that temporary gzip despite identical input
  // files and uncompressed stream. Keep the original transport hash for audit.
  const current = JSON.parse(JSON.stringify(source));
  if (current.shared && sha(recorded?.transportSha256)) current.transportSha256 = recorded.transportSha256;
  return same(current, recorded);
}

function checkRenderer(info, width, antialias) {
  need(Number.isInteger(width) && typeof antialias === 'boolean' && info?.width === width && info.height === width * 16 / 9 && info.antialias === antialias &&
    info.alpha === false && info.colorSpace === 'srgb' && Number.isSafeInteger(info.samples) &&
    (antialias ? info.samples >= 2 : info.samples === 0) && typeof info.browser === 'string' && info.browser &&
    typeof info.adapter === 'string' && info.adapter && info.modules && Object.keys(info.modules).length > 0 &&
    Object.values(info.modules).every(sha), 'Invalid WebGL2 buffer or renderer identity.');
}

// Recompile only when the author asks for an independent link back to a
// six-mesh presenter project. Compare the raw stream across gzip versions.
async function bindProject(project, source) {
  const { pack } = await import('./pack.mjs');
  const { tmpdir } = await import('node:os');
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'presenter-repack-'));
  try {
    const take = takeDigest(project);
    const site = join(root, 'pack');
    pack(project, site);
    const rebuilt = readPack(site).source;
    const fields = ['rawSha256', 'wavSha256', 'fingerprint', 'line', 'captions', 'performer', 'portraitId'];
    need(fields.every(key => same(rebuilt[key], source[key])) && takeDigest(project) === take,
      'The project does not match the packed performance.');
    return take;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function frameRecord(index, png, renderer) {
  const pixels = pngPixels(png, renderer.width, renderer.height);
  need(pixels, 'Unreadable PNG or wrong dimensions at frame ' + index);
  for (let i = 3; i < pixels.length; i += 4) need(pixels[i] === 255, 'Unexpected transparency at frame ' + index);
  return { index, sample: index * rate / fps, caption: captionAt(renderer.source.captions, index),
    bytes: png.length, sha256: digest(png), rgbaSha256: digest(pixels) };
}

function movieRecord(root, renderer, pictures, posters) {
  const bytes = read(join(root, manifest));
  const { format, target, toolchain, profile: p, outputs } = JSON.parse(bytes);
  const packets = pictures.map(({ index: frame, bytes, sha256 }) =>
    ({ frame, bytes, sha256, ...(posters.includes(frame) && { poster: true }) }));
  need(format === 'riffglass.artifacts/1' && target === 'Mira' && toolchain === renderer.sdk &&
    p?.kind === 'presenter-stream' && p.target === target && p.rate === String(fps) &&
    p.frames === count && same(p.range, [0, count]) && p.width === renderer.width && p.height === renderer.height &&
    same(p.renderer, renderer) && same(p.packets, packets) && p.mix?.sampleRate === rate && p.mix.channels === 2 &&
    same(p.mix.sampleRange, [0, samples]) && outputs?.['webgl.wav']?.sha256 === renderer.source.wavSha256,
    'The WebGL2 movie differs from the capture or master.');
  return { manifestSha256: digest(bytes), reportSha256: digest(read(join(root, 'report.json'))) };
}

function selectedFiles(root, records) {
  const files = readdirSync(root).filter(f => /\.png$/i.test(f)).sort();
  need(same(files, records.map(r => name(r.index)).sort()), 'Unexpected set of PNG frames.');
}

// Only one decoded PNG is resident at a time. The second pass seeks back
// into this same context and checks both pixel and compressed byte equality.
export async function exportTake(browser, site, directory, options = {}) {
  const { width = portrait.width, antialias = true, frames, posters = [], project, signal, onFrame } = options;
  selection(options);
  signal?.throwIfAborted();
  const dest = destination(directory, site, project);
  const stage = mkdtempSync(join(dirname(dest), '.webgl-'));
  const output = join(stage, 'delivery');
  try {
    const receipt = await withFrames(browser, site, { width, antialias, signal }, async capture => {
      const { source, wav, frame, renderer: device } = capture;
      checkRenderer(device, width, antialias);
      const take = project ? await bindProject(project, source) : undefined;
      const renderer = { backend: 'webgl2', sdk: version, temporal: 1, ...device,
        source: JSON.parse(JSON.stringify(source)), ...(take && { take }) };
      const pictures = [];
      async function draw(index, probe = false) {
        signal?.throwIfAborted();
        const row = await frame(index);
        const record = frameRecord(index, row.png, renderer);
        need(row.index === index && row.sample === record.sample && row.caption === record.caption &&
          row.sha256 === record.sha256 && row.rgbaSha256 === record.rgbaSha256, 'Wrong WebGL2 readback at ' + index);
        if (probe) {
          need(same(record, pictures.find(p => p.index === index)), 'Seek changed frame ' + index);
        } else pictures.push(record);
        await onFrame?.({ ...record, probe, ms: row.ms, calls: row.calls, triangles: row.triangles });
        signal?.throwIfAborted();
        return row.png;
      }
      let movie;
      if (frames) {
        mkdirSync(output);
        for (const index of frames) writeFileSync(join(output, name(index)), await draw(index), { flag: 'wx' });
      } else {
        await encodeMovie({ directory: output, name: 'webgl', target: 'Mira', width, height: renderer.height,
          frames: count, fps, renderer, wav, posters, signal, png: i => draw(i) });
        movie = movieRecord(output, renderer, pictures, posters);
      }
      const selected = frames ?? all;
      const probes = options.probe ?? [selected[Math.floor((selected.length - 1) / 2)], selected[0], selected.at(-1)]
        .filter((i, n, group) => group.indexOf(i) === n);
      for (const i of probes) await draw(i, true);
      return { schema, renderer, pictures, probes, ...(movie && { movie, posters }) };
    });
    signal?.throwIfAborted();
    const { source, take } = receipt.renderer;
    need(same(JSON.parse(JSON.stringify(readPack(site).source)), source) && (!take || takeDigest(project) === take),
      'The source changed during WebGL2 export.');
    writeFileSync(join(output, 'webgl.json'), JSON.stringify({ ...receipt, sha256: seal(receipt) }, null, 2) + '\n');
    destination(dest);
    renameSync(output, dest);
    return summary(dest, receipt, Boolean(project));
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

function summary(directory, receipt, projectChecked) {
  const { renderer, pictures, probes, movie } = receipt;
  return { directory, ...(movie && { movie: join(directory, 'build/webgl.mp4') }),
    frames: pictures.map(p => p.index), probes, renderer, projectChecked, sha256: seal(receipt) };
}

// Bind an existing export to today's selected source. The browser, adapter
// and module digests describe the original run, not the checking machine.
export async function verifyExport(directory, site, options = {}) {
  selection(options);
  const { width, antialias, project, signal } = options;
  signal?.throwIfAborted();
  const root = realpathSync(directory);
  const file = join(root, 'webgl.json');
  const bytes = read(file);
  const { sha256, ...receipt } = JSON.parse(bytes);
  const { renderer, pictures, probes, movie, posters } = receipt;
  need(receipt.schema === schema && seal(receipt) === sha256, 'Invalid WebGL2 receipt checksum.');
  need(renderer?.backend === 'webgl2' && renderer.temporal === 1 && typeof renderer.sdk === 'string' &&
    renderer.sdk && (renderer.take === undefined || sha(renderer.take)), 'Unexpected WebGL2 profile.');
  selection({ width: renderer.width, antialias: renderer.antialias });
  checkRenderer(renderer, width ?? renderer.width, antialias ?? renderer.antialias);
  const { source } = readPack(site);
  need(archivedSource(source, renderer.source), 'Changed WebGL2 source pack.');
  if (project) {
    const take = await bindProject(project, source);
    need(!renderer.take || renderer.take === take, 'Changed source project seal.');
  }
  need(Array.isArray(pictures) && pictures.length <= count, 'Missing WebGL2 frame records.');
  const frames = pictures.map(p => p.index);
  indices(frames, 'captured');
  selection({ frames, probe: probes });
  need(probes?.length && pictures.every(p => p.sample === p.index * rate / fps &&
    p.caption === captionAt(source.captions, p.index) && sha(p.sha256) && sha(p.rgbaSha256) &&
    Number.isSafeInteger(p.bytes) && p.bytes >= 57 && p.bytes <= 16 << 20), 'Invalid frame timing or digest.');
  if (movie) {
    need(!options.frames && same(frames, all) && Array.isArray(posters) &&
      (!options.posters || same(posters, options.posters)), 'Wrong movie or poster selection.');
    if (posters.length) indices(posters, 'poster');
    need(same(movieRecord(root, renderer, pictures, posters), movie), 'Changed movie manifest or report.');
    await verifyMovie(root, 'webgl', { signal });
    need(same(movieRecord(root, renderer, pictures, posters), movie), 'Movie changed during verification.');
  } else {
    need(!posters && !options.posters && (!options.frames || same(frames, options.frames)), 'Wrong PNG selection.');
  }
  const retained = pictures.filter(p => !movie || posters.includes(p.index));
  if (retained.length) {
    const folder = movie ? join(root, 'posters') : root;
    selectedFiles(folder, retained);
    for (const row of retained) {
      signal?.throwIfAborted();
      const png = read(join(folder, name(row.index)), 16 << 20);
      need(same(frameRecord(row.index, png, renderer), row), 'Changed WebGL2 picture at ' + row.index);
    }
  }
  need(read(file).equals(bytes), 'Receipt changed during verification.');
  return summary(root, receipt, Boolean(project));
}

export function options(argv) {
  const { values: v, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    width: { type: 'string' }, frames: { type: 'string' }, posters: { type: 'string' }, probe: { type: 'string' },
    'no-aa': { type: 'boolean' }, swiftshader: { type: 'boolean' }, project: { type: 'string' },
    verify: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (v.help) return { help: true };
  need(positionals.length === 2 && positionals.every(Boolean) && v.project !== '' &&
    !(v.verify && (v.swiftshader || v.probe !== undefined)), usage);
  const number = s => {
    need(/^\d+$/.test(s), 'Expected whole numbers.');
    return Number(s);
  };
  const opts = { width: v.width === undefined ? undefined : number(v.width), antialias: v['no-aa'] ? false : undefined,
    frames: v.frames === 'all' ? all : v.frames?.split(',').map(number), project: v.project,
    posters: v.posters?.split(',').map(number), probe: v.probe?.split(',').map(number) };
  selection(opts);
  return { positionals, opts, verify: v.verify, swiftshader: v.swiftshader };
}

async function main() {
  const { help, verify, positionals, opts, swiftshader } = options(process.argv.slice(2));
  if (help) return console.log(usage);
  const cancel = new AbortController();
  const stop = () => cancel.abort(Error('Interrupted WebGL2 export.'));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  let browser;
  try {
    opts.signal = cancel.signal;
    const [first, second] = positionals;
    if (verify) return console.log(JSON.stringify(await verifyExport(first, second, opts), null, 2));
    destination(second, first, opts.project);
    const { PRESENTER_PLAYWRIGHT: path, PRESENTER_BROWSER, RIFFGLASS_CHROME, PRESENTER_LOW_MEMORY } = process.env;
    const { chromium } = await import(path ? pathToFileURL(resolve(path)).href : 'playwright');
    browser = await chromium.launch({ headless: true, executablePath: PRESENTER_BROWSER ?? RIFFGLASS_CHROME,
      timeout: 180000, args: ['--disable-background-networking', '--disable-component-update', '--disable-crash-reporter',
        '--disable-dev-shm-usage', '--mute-audio', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND',
        ...(swiftshader ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : []),
        ...(PRESENTER_LOW_MEMORY === '1' ? ['--single-process', '--no-zygote', '--in-process-gpu'] : [])] });
    const result = await exportTake(browser, first, second, {
      ...opts, onFrame: row => console.error(JSON.stringify(row)),
    });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await browser?.close();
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
