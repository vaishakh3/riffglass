// Render an isolated, trusted local Riffglass project to numbered PNGs.
// The range is a work request, not part of the identity of a picture. Pin
// the full project, SDK and sample grid once, even for a one-frame proof.
import { createHash, randomUUID } from 'node:crypto';
import {
  linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { openProject, version } from '../../src/api.mjs';
import { takeDigest } from './cycles/take.mjs';

const usage = 'node --expose-gc --max-old-space-size=2000 benchmarks/presenter/native-frames.mjs ' +
  'PROJECT DIRECTORY [--target NAME] [--size 1080x1920] [--spatial 1|2] [--range FIRST:END] ' +
  '[--resume | --verify] [--probe 0,21,0]\n' +
  'Use a new directory outside PROJECT. END is exclusive. Probes redraw selected frames in the given order.';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => JSON.stringify(value, null, 2) + '\n';
const stat = path => lstatSync(path, { throwIfNoEntry: false });
const stem = index => String(index).padStart(4, '0');

function regular(file, limit) {
  const entry = stat(file);
  if (!entry?.isFile() || entry.size > limit) throw Error('Expected a bounded regular file: ' + file);
  return readFileSync(file);
}

// The SDK estimate binds reachable inputs. Also pin non-rendered evidence
// (speech alignment, strand guides, lock files), local engine edits and the
// frame driver. These generated projects are small, self-contained folders.
function tree(root) {
  const seal = createHash('sha256');
  function visit(folder, prefix) {
    for (const name of readdirSync(folder).sort()) {
      const path = join(folder, name);
      if (lstatSync(path).isDirectory()) visit(path, prefix + name + '/');
      else seal.update(JSON.stringify([prefix + name, hash(regular(path, 64 << 20))]) + '\n');
    }
  }
  visit(root, '');
  return seal.digest('hex');
}

function sdkDigest() {
  const src = dirname(fileURLToPath(import.meta.resolve('../../src/api.mjs')));
  const files = [join(src, '../package.json'), join(src, '../package-lock.json'),
    fileURLToPath(import.meta.url), fileURLToPath(import.meta.resolve('./cycles/take.mjs'))];
  return hash(json([tree(src), ...files.map(file => hash(readFileSync(file)))]));
}

// Publish only complete files, without replacing another worker's output.
// Temporary files left by a killed process cannot be mistaken for pictures.
function publish(ledger, file, bytes) {
  const temp = join(ledger, '.' + randomUUID() + '.tmp');
  writeFileSync(temp, bytes, { flag: 'wx', flush: true });
  try {
    linkSync(temp, file);
  } finally {
    unlinkSync(temp);
  }
}

function openLedger(output, recipe, existing) {
  const manifest = join(output, 'native.json'), ledger = join(output, '.native');
  const data = json(recipe), render = hash(data);
  if (existing) {
    if (!stat(output)?.isDirectory() || !stat(ledger)?.isDirectory()) throw Error('Missing native frame directory.');
    if (regular(manifest, 16384).toString() !== data) {
      throw Error('The project, renderer or settings changed. Use a new directory.');
    }
  } else {
    if (stat(output)) throw Error('Use a new directory or pass --resume.');
    mkdirSync(output);
    mkdirSync(ledger);
    publish(ledger, manifest, data);
  }
  function frame(index, png) {
    const name = stem(index) + '.png', path = join(output, name);
    const receipt = join(ledger, stem(index) + '.json');
    const present = stat(path);
    if (present && !stat(receipt)) throw Error('Missing receipt for ' + name);
    if (!present && !png) return;
    const bytes = present ? regular(path, 64 << 20) : png;
    const sha256 = hash(bytes), record = json({ render, files: { [name]: sha256 } });
    if (stat(receipt)) {
      if (regular(receipt, 4096).toString() !== record) throw Error('Changed picture or receipt: ' + name);
    } else {
      // A receipt without its picture is safe to resume only if the new
      // picture is byte-identical to the one we had intended to publish.
      publish(ledger, receipt, record);
    }
    if (!present) publish(ledger, path, bytes);
    if (present && png && hash(png) !== sha256) throw Error('Redraw differs for ' + name);
    return { frame: index, bytes: bytes.length, sha256 };
  }
  return { render, frame };
}

function cost(start, cpu) {
  const { user, system } = process.cpuUsage(cpu);
  return {
    elapsedMs: Math.round(performance.now() - start), cpuMs: Math.round((user + system) / 1000),
    rssMiB: Math.round(process.memoryUsage.rss() / 1048576),
  };
}

export function nativeFrames(directory, destination, {
  target, size = '1080x1920', spatial = 1, range, resume = false, verify = false, probe = [], onFrame,
} = {}) {
  const start = performance.now(), cpu = process.cpuUsage();
  if (resume && verify) throw Error('Choose --resume or --verify.');
  const root = realpathSync(directory), output = resolve(destination);
  const outside = relative(root, join(realpathSync(dirname(output)), basename(output)));
  if (!(isAbsolute(outside) || outside === '..' || outside.startsWith('..' + sep))) {
    throw Error('Choose an output outside the input project.');
  }
  const project = tree(root), sdk = sdkDigest();
  const source = openProject(root);
  if (target === undefined) {
    const films = source.targets().filter(item => item.kind === 'film');
    if (films.length !== 1) throw Error('Choose a film with --target.');
    target = films[0].name;
  }
  const film = source.film(target);
  const { frames, fps, seconds } = film;
  const { fingerprint, width, height, range: [first, last] } = film.estimate({
    size, spatial, range: range ?? [0, frames],
  });
  if (!probe.every(i => Number.isSafeInteger(i) && first <= i && i < last)) {
    throw Error('Choose probe frames in the requested range.');
  }
  const take = stat(join(root, 'performance.json')) ? takeDigest(root) : null;
  function unchanged() {
    if (project !== tree(root) || sdk !== sdkDigest()) throw Error('Project or SDK changed while rendering.');
  }
  unchanged();
  const recipe = {
    schema: 'presenter.native/1', project, sdk, fingerprint, version,
    runtime: { node: process.version, zlib: process.versions.zlib, platform: process.platform, arch: process.arch },
    shot: { name: target, take, frames, fps, seconds, width, height },
    settings: { backend: 'software', spatial, temporal: 1 },
  };
  const ledger = openLedger(output, recipe, resume || verify);
  function draw(i) {
    global.gc?.();
    return film.framePng(i, width, height, { spatial });
  }
  let reused = 0;
  const checksums = [];
  for (let i = first; i < last; i++) {
    const at = performance.now(), before = process.cpuUsage();
    let row = ledger.frame(i);
    const cached = Boolean(row);
    if (cached) reused++;
    else if (verify) throw Error('Missing picture: ' + stem(i) + '.png');
    else row = ledger.frame(i, draw(i));
    checksums.push(row.sha256);
    onFrame?.({ ...row, cached, ...cost(at, before) });
  }
  for (const i of probe) {
    const at = performance.now(), before = process.cpuUsage();
    const drawn = draw(i);
    const row = ledger.frame(i);
    if (!row || row.sha256 !== checksums[i - first] || hash(drawn) !== row.sha256) {
      throw Error('Probe differs from saved picture: ' + stem(i) + '.png');
    }
    onFrame?.({ ...row, probe: true, ...cost(at, before) });
  }
  unchanged();
  return {
    ...recipe, render: ledger.render, range: [first, last], framesSha256: hash(checksums.join('')),
    rendered: last - first - reused, reused, probe, ...cost(start, cpu),
    peakRssMiB: Math.round(process.resourceUsage().maxRSS / 1024),
  };
}

function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    target: { type: 'string' }, size: { type: 'string' }, spatial: { type: 'string' },
    range: { type: 'string' }, probe: { type: 'string' }, resume: { type: 'boolean' },
    verify: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) return console.log(usage);
  if (positionals.length !== 2 || !positionals.every(Boolean) ||
      (values.range !== undefined && !/^\d+:\d+$/.test(values.range)) ||
      (values.probe !== undefined && !/^\d+(,\d+)*$/.test(values.probe)) ||
      (values.spatial !== undefined && !/^[12]$/.test(values.spatial))) throw Error(usage);
  const result = nativeFrames(...positionals, {
    ...values, range: values.range?.split(':').map(Number), probe: values.probe?.split(',').map(Number),
    spatial: Number(values.spatial ?? 1), onFrame: row => console.error(JSON.stringify(row)),
  });
  console.log(json(result).trimEnd());
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error([error.message, ...(error.notes ?? [])].join('\n'));
    process.exitCode = 1;
  }
}
