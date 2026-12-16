// Prospective follow-up on the eight archived shots. Never search for an angle.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { pngPixels } from '../../src/png-input.mjs';

const root = resolve(import.meta.dirname, '../..');
const study = 'benchmarks/angle-recovery/', archive = 'docs/' + study;
const firstSha256 = '1af6ff53a1b2ef1100cd4b09b4b586a12fb3942d2999e494e0033fa5d03a96f7';
const ids = ['back-of-dial', 'front-of-port', 'second-key', 'twin-studs'];
const frames = [2, 3, 4, 5, 6, 7, 8, 9], sides = ['before', 'after'];
const read = path => readFileSync(join(root, path));
const hash = data => createHash('sha256').update(data).digest('hex');
const info = data => ({ bytes: Buffer.byteLength(data), sha256: hash(data) });
const json = value => JSON.stringify(value) + '\n';
const write = (path, data) => writeFileSync(path, data, { flag: 'wx' });
const round = value => Math.round(1e6 * value) / 1e6;
const metrics = ['deltaE', 'deltaL', 'deltaC', 'deltaAB'];

// Compare in the same representation as the first JSON report, including
// the conversion of signed zeros to zero. Do not introduce a new tolerance.
const same = (value, archived) => equal(JSON.parse(json(value)), archived);

function projectFiles(source) {
  return { 'main.rg': source, 'riffglass.json': read('templates/asset/riffglass.json'),
    'riffglass.lock.json': read('templates/asset/riffglass.lock.json') };
}
function snapshot(files) {
  return hash(JSON.stringify(Object.keys(files).sort().map(name => [name, info(files[name])])));
}

// Freeze hashes only. No SDK inspection, framing, rendering or masks here.
async function prepare(revision) {
  assert.match(revision, /^[0-9a-f]{40}$/, 'Supply the full contrast runner commit');
  const bytes = gunzipSync(read(archive + 'report.json.gz'));
  assert.equal(hash(bytes), firstSha256);
  const first = JSON.parse(bytes);
  assert.equal(process.version, first.node);
  for (const file of ['cases.mjs', 'run.mjs', 'PROTOCOL.md', 'geometry.mjs', 'INPUTS.sha256']) {
    assert.equal(hash(read(study + file)), first.current[study + file], file);
  }
  const { cases } = await import('./cases.mjs');
  const specs = cases();
  const recoveries = first.cases.filter(row => row.status === 'proposed');
  assert.deepEqual(recoveries.map(row => row.id), ids);
  const projects = recoveries.map(row => {
    const { id, part, size, proposal, start } = row;
    const { source } = specs.find(spec => spec.id === id);
    const { before, after, offset, value } = proposal;
    assert.deepEqual([row.passed, row.after.mode, proposal.path, proposal.id, before, after],
      [true, 'proposal', 'main.rg', 'main.rg#start_detail', start + 'deg', value + 'deg']);
    assert.equal(source.slice(offset, offset + before.length), before);
    const texts = { before: source, after: source.slice(0, offset) + after + source.slice(offset + before.length) };
    const plan = { id, part, size, start, proposal: value };
    for (const side of sides) {
      assert.deepEqual(info(texts[side]), row[side].source);
      const project = snapshot(projectFiles(texts[side]));
      if (side === 'before') assert.equal(project, row.originalFiles.initial);
      const sheet = read(archive + id + '-' + side + '.png');
      assert.equal(hash(sheet), row[side].sheet.sha256);
      plan[side] = { project, source: row[side].source.sha256, sheet: row[side].sheet.sha256 };
    }
    return { row, texts, plan };
  });
  const files = ['package.json', 'package-lock.json', study + 'CONTRAST.md', study + 'contrast.mjs',
    'test/angle-contrast.test.mjs', 'test/part-contrast.test.mjs'];
  const hashes = Object.fromEntries(files.map(file => [file, hash(read(file))]));
  const paths = readdirSync(join(root, 'src'), { recursive: true }).sort()
    .filter(name => lstatSync(join(root, 'src', name)).isFile());
  assert.ok(paths.includes('part-contrast.mjs') && paths.includes('inspection.mjs'));
  const src = hash(json(paths.map(name => [name, hash(read('src/' + name))])));
  const plan = { format: 'riffglass.angle-contrast/1', revision, node: process.version,
    platform: process.platform, arch: process.arch, src, hashes, original: first.revision,
    firstSha256, frames, cases: projects.map(p => p.plan) };
  return { plan, projects };
}

function classify(c, width, height) {
  if (typeof c?.reason === 'string' && c.reason) return 'unsupported';
  const { pixels, pairs, excludedPairs, nearEqualThreshold, nearEqualPairs, nearEqualFraction, touchesBorder } = c;
  const total = width * height;
  assert.ok([pixels, pairs, excludedPairs, nearEqualPairs].every(n => Number.isSafeInteger(n) && n >= 0));
  assert.ok(pixels <= total && typeof touchesBorder === 'boolean');
  assert.ok(pairs + excludedPairs <= Math.min(4 * pixels, 4 * (total - pixels), 2 * total - width - height));
  assert.equal(pairs + excludedPairs > 0, pixels > 0 && pixels < total);
  assert.equal(nearEqualThreshold, 0.02);
  assert.ok(nearEqualPairs <= pairs);
  assert.equal(nearEqualFraction, pairs ? round(nearEqualPairs / pairs) : null);
  for (const key of metrics) {
    if (!pairs) assert.equal(c[key], null);
    else {
      const { p10, median, p90 } = c[key];
      assert.ok([p10, median, p90].every(Number.isFinite) && 0 <= p10 && p10 <= median && median <= p90);
    }
  }
  if (!pixels) return 'hidden';
  if (pairs) return 'measured';
  return excludedPairs ? 'excluded' : 'no-boundary';
}

function median(values) {
  const n = values.length;
  if (!n) return null;
  values.sort((a, b) => a - b);
  return round((values[(n - 1) >> 1] + values[n >> 1]) / 2);
}

function summarize(samples) {
  const count = category => samples.filter(s => s.category === category).length;
  const categories = Object.fromEntries(['hidden', 'measured', 'no-boundary', 'excluded', 'unsupported', 'invalid']
    .map(key => [key, count(key)]));
  const measured = samples.filter(s => s.category === 'measured').map(s => s.contrast);
  const pairs = measured.reduce((n, c) => n + c.pairs, 0);
  const near = measured.reduce((n, c) => n + c.nearEqualPairs, 0);
  const halfOrMore = measured.filter(c => 2 * c.nearEqualPairs >= c.pairs).length;
  const frameMedians = Object.fromEntries(metrics.map(key => [key, median(measured.map(c => c[key].median))]));
  frameMedians.nearEqualFraction = median(measured.map(c => c.nearEqualFraction));
  return { categories, pairs, nearEqualPairs: near, pooledNearEqualFraction: pairs ? round(near / pairs) : null,
    frameMedians, halfOrMore, predictionCriterion: measured.length === 8 ? halfOrMore >= 4 : null };
}

function problem(error) {
  return String(error.message ?? error).slice(0, 240);
}

// A single call for the whole sheet, plus the original independent framing
// and single-frame PNG paths. Keep the other frames if any one check fails.
export function inspectSide(sdk, row, side) {
  const { size, part } = row;
  const [width, height] = size.split('x').map(Number);
  const expected = row[side], errors = [];
  const check = (condition, message) => { if (!condition) errors.push(message); };
  const options = { size, subject: 'product', part, margin: 0.12 };
  function attempt(name, inspect) {
    try { return inspect(); }
    catch (error) { errors.push(name + ' — ' + problem(error)); }
  }
  const film = attempt('Film', () => sdk.film('Film'));
  check(film, 'Missing film');
  if (film) attempt('Framing', () => {
    check(equal([film.frames, film.fps, film.seconds], [12, 8, 1.5]), 'Film timing changed');
    const framing = film.framing({ ...options, shot: 'detail', clearance: 0.05 });
    check(same(framing, expected.framing), 'Archived framing differs');
  });
  const inspection = attempt('Sheet', () => sdk.inspect('Film', { ...options, frames: frames.slice() }));
  const report = inspection?.report;
  check(report, 'Missing inspection');
  let sheet, image;
  if (inspection) attempt('Inspection', () => {
    sheet = hash(inspection.png);
    check(sheet === report.sha256 && sheet === expected.sheet.sha256, 'Sheet SHA-256 mismatch');
    check(report.quality === 'layout' && report.subject === options.subject && report.part === part &&
      equal(report.grid, expected.framing.grid) && equal(report.tile, { width, height }) &&
      equal(report.tiles.map(tile => tile.frame), frames), 'Wrong inspection selection');
    image = pngPixels(inspection.png, report.width, report.height);
    check(image, 'Cannot decode inspection PNG');
  });
  const samples = frames.map((frame, i) => {
    const tile = report?.tiles?.[i], saved = expected.framing.samples[i];
    const sample = { frame, visible: saved.subject.visible, potential: saved.subject.potential,
      contrast: tile?.contrast ?? null, category: 'invalid' };
    const verify = (ok, text) => check(ok, 'Frame ' + frame + ' ' + text);
    if (tile) attempt('Tile ' + frame, () => {
      verify(tile.frame === frame && tile.shot === 'detail' && same(tile.flags, saved.flags) &&
        same(tile.subject, saved.subject), 'inspection disagrees with first-run framing');
    });
    if (film) attempt('Frame ' + frame, () => {
      const picture = film.framePng(frame, width, height);
      sample.sha256 = hash(picture);
      verify(sample.sha256 === row.frames[frame][side].sha256, 'PNG SHA-256 mismatch');
      if (tile && image) {
        const pixels = pngPixels(picture, width, height);
        const layout = tile.x === i % 4 * width && tile.y === Math.floor(i / 4) * (height + 24);
        verify(layout && equalRows(image, pixels, report.width, width, height, tile), 'tile differs from the PNG');
      }
    });
    try {
      const c = sample.contrast;
      sample.category = classify(c, width, height);
      const wanted = side === 'before' ? 'hidden' : 'measured';
      verify(sample.category === wanted && Boolean(sample.visible) === (wanted === 'measured'),
        'expected ' + wanted + ', got ' + sample.category);
      verify(c.excludedPairs === 0 && c.touchesBorder === false, 'expected opaque and inset');
    } catch (error) { verify(false, 'invalid contrast — ' + problem(error)); }
    return sample;
  });
  const summary = summarize(samples);
  if (errors.length) summary.predictionCriterion = null;
  return { source: expected.source.sha256, sheet, samples, summary, errors };
}

function equalRows(sheet, pixels, stride, width, height, { x, y }) {
  for (let i = 0; i < height; i++) {
    const offset = ((y + i) * stride + x) * 4;
    if (!sheet.subarray(offset, offset + width * 4).equals(pixels.subarray(i * width * 4, (i + 1) * width * 4))) return false;
  }
  return true;
}

async function measure(out) {
  assert.equal(relative(root, out).split(sep)[0], '..', 'Use the frozen directory outside the checkout');
  const frozen = readFileSync(join(out, 'plan.json'));
  const { plan, projects } = await prepare(JSON.parse(frozen).revision);
  assert.equal(json(plan), frozen.toString(), 'Frozen inputs changed');
  const run = join(out, 'run');
  mkdirSync(run);
  const { openProject } = await import('riffglass');
  const results = [];
  for (const { row, texts, plan: spec } of projects) {
    const result = { id: row.id, part: row.part, size: row.size };
    for (const side of sides) {
      const name = row.id + '-' + side;
      const path = join(run, name);
      try {
        mkdirSync(path);
        for (const [file, bytes] of Object.entries(projectFiles(texts[side]))) write(join(path, file), bytes);
        const digest = () => snapshot(Object.fromEntries(readdirSync(path).map(file => [file, readFileSync(join(path, file))])));
        assert.equal(digest(), spec[side].project);
        result[side] = inspectSide(openProject(path), row, side);
        if (digest() !== spec[side].project) result[side].errors.push('Project changed during inspection');
      } catch (error) {
        result[side] ??= { errors: [], samples: [] };
        result[side].errors.push(problem(error));
      }
      if (result[side].errors.length && result[side].summary) result[side].summary.predictionCriterion = null;
      write(join(run, name + '.json'), json(result[side]));
    }
    results.push(result);
  }
  const all = results.flatMap(row => sides.map(side => row[side]));
  const samples = all.flatMap(side => side.samples);
  const count = category => samples.filter(s => s.category === category).length;
  const hidden = count('hidden'), measured = count('measured');
  const valid = hidden === 32 && measured === 32 && all.every(s => s.samples.length === 8 && !s.errors.length &&
    s.samples.every(sample => sample.sha256));
  const summary = { valid, hidden, measured,
    prediction: Object.fromEntries(results.map(row => [row.id, row.after.summary?.predictionCriterion ?? null])) };
  const report = { revision: plan.revision, planSha256: hash(frozen), firstSha256, summary, cases: results };
  write(join(run, 'report.json'), json(report));
  console.log(JSON.stringify({ ...summary, reportSha256: hash(json(report)) }));
  if (!valid) process.exitCode = 1;
}

if (import.meta.main) {
  const [mode, arg, directory, ...extra] = process.argv.slice(2);
  if (mode === 'freeze' && arg && directory && !extra.length) {
    const out = join(realpathSync(dirname(resolve(directory))), basename(resolve(directory)));
    assert.equal(relative(root, out).split(sep)[0], '..', 'Use a new directory outside the checkout');
    const { plan } = await prepare(arg);
    mkdirSync(out, { mode: 0o700 });
    write(join(out, 'plan.json'), json(plan));
    console.log(hash(json(plan)));
  } else if (mode === 'measure' && arg && !directory) await measure(realpathSync(arg));
  else throw Error('Use freeze REV NEW_DIRECTORY or measure DIRECTORY.');
}
