// Compare two contact sheets from a fresh project copy with previewControl.
// Run against the trusted source checkout. Only local software inspections are used.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { openProject } from 'riffglass';

const custom = `use "finish.rg"
const offset: Length = control(0m, min = 0m, max = 5m, step = 0.1m, label = "Reach")
const home = point3(0m, 0m, 0m)
const lens = orthographic(point3(0m, 0m, 5m), home, 4m)
const block = object3d("lead", box(1m, 1m, 1m).paint("#e63742"), home).motion([
    poseKey(0s, home), poseKey(500ms, point3(offset, 0m, 0m)), poseKey(1s, home)
])
const Badge = merge([box(1m, 1m, 1m), box(0.5m, 0.5m, 0.1m).paint(tint).at(0m, 0m, -0.55m)])
video Slide { sequence [sceneShot(scene3d([block], lens), 1s)] }
export Slide to "slide.mp4" at 24fps
export Badge to "badge.glb"
`;
const examples = [
  ['motion', 'templates/motion', 'OrbitStudy', 'Set station base color to #233748',
    { size: '192x108', frames: [321, 0, 60, 449] }],
  ['posts', 'templates/asset', 'CreekCrossing', ['main.rg#creekPosts', 12],
    { size: '80x80', views: ['high', 'front', 'right', 'back'] }],
  ['automatic', 'custom', 'Slide', 'Set reach to 3m', { size: '80x80', count: 4, subject: 'lead', margin: 0.1 }],
  ['hidden', 'custom', 'Badge', 'Set rear color to #7af011', { size: '80x80', views: ['back', 'front', 'rear'] }],
  ['glaze', 'docs/examples/workshop', 'Cup', 'Set cup glaze to #b64720', { size: '80x80', views: ['front', 'quarter'] }],
];
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const selected = ({ report }) => report.tiles.map(tile => tile.frame ?? tile.view);
const requestFor = (project, target, edit) => typeof edit === 'string' ? edit :
  { sheetRevision: project.controlSheet(target).sheetRevision, selection: edit };
const folder = source => fileURLToPath(new URL('../' + source, import.meta.url));

function snapshot(root) {
  return readdirSync(root, { recursive: true }).sort().map(path => {
    const file = join(root, path), stat = statSync(file, { bigint: true });
    return [path, stat.ctimeNs, stat.isFile() ? digest(readFileSync(file)) : null];
  });
}

// Decode the encoder's unfiltered, 8-bit RGBA PNGs directly with zlib.
// Count differing pixels, not channels. Letters and warnings sit below the tiles.
function raster({ png, report: { width, height, sha256 } }) {
  assert.equal(digest(png), sha256);
  const bytes = Buffer.from(png), chunks = [];
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20), ...bytes.subarray(24, 29)],
    [width, height, 8, 6, 0, 0, 0]);
  for (let i = 8, size; i < bytes.length; i += size + 12) {
    size = bytes.readUInt32BE(i);
    if (bytes.toString('ascii', i + 4, i + 8) === 'IDAT') chunks.push(bytes.subarray(i + 8, i + 8 + size));
  }
  const stride = 1 + 4 * width;
  const data = inflateSync(Buffer.concat(chunks), { maxOutputLength: stride * height });
  assert.equal(data.length, stride * height);
  for (let y = 0; y < height; y++) assert.equal(data[y * stride], 0);
  return (x, y) => data.readUInt32BE(y * stride + 1 + x * 4);
}

function difference(inspection, saved) {
  assert.deepEqual(selected(saved), selected(inspection));
  const { width, height, tile, tiles } = inspection.report;
  const a = raster(inspection), b = raster(saved);
  function count(x, y, w, h) {
    let changed = 0;
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) if (a(i, j) !== b(i, j)) changed++;
    return changed;
  }
  const pixels = tiles.map(({ x, y }) => count(x, y, tile.width, tile.height));
  return { pixels, outside: count(0, 0, width, height) - pixels.reduce((a, b) => a + b, 0) };
}

function copyAndInspect(root, project, target, request, options) {
  const proposal = project.proposeControl(target, request);
  assert.equal(proposal.status, 'proposed');
  const copy = mkdtempSync(join(root, 'copy-'));
  try {
    cpSync(project.root, copy, { recursive: true });
    const { path, expectedSha256, offset, before, after } = proposal;
    const file = join(copy, path), source = readFileSync(file, 'utf8');
    assert.equal(digest(source), expectedSha256);
    assert.equal(source.slice(offset, offset + before.length), before);
    writeFileSync(file, source.slice(0, offset) + after + source.slice(offset + before.length));
    const inspection = openProject(copy).inspect(target, options);
    const { count, ...matched } = options;
    if (inspection.report.type === 'Video') matched.frames = selected(inspection);
    else matched.views = selected(inspection);
    const saved = project.inspect(target, matched);
    return { ...proposal, inspection, comparison: { saved } };
  } finally { rmSync(copy, { recursive: true, force: true }); }
}

function measure(run) {
  const cpu = process.cpuUsage(), start = performance.now();
  const value = run();
  const elapsed = performance.now() - start, { user, system } = process.cpuUsage(cpu);
  return { value, timing: [Number(elapsed.toFixed(3)), (user + system) / 1000] };
}

function exercise(root, [name, source, target, edit, options]) {
  const path = join(root, name);
  const base = folder(source === 'custom' ? 'templates/asset' : source);
  cpSync(base, path, { recursive: true, filter: file => file === base || file === join(base, 'lib') ||
    file.endsWith('.rg') || ['riffglass.json', 'riffglass.lock.json', 'variants.json', 'organizer.json', 'tour.json'].includes(basename(file)) });
  if (source === 'custom') {
    writeFileSync(join(path, 'main.rg'), custom);
    writeFileSync(join(path, 'finish.rg'), '// 🎨\npub const tint: String = control("#233748", label = "Rear color")\n');
  }
  const initial = snapshot(root), project = openProject(path);
  const request = requestFor(project, target, edit);
  const run = {
    copy: () => copyAndInspect(root, project, target, request, options),
    native: () => project.previewControl(target, request, { ...options, compare: true }),
  };
  const reference = run.copy();
  const { inspection, comparison: { saved }, ...proposal } = reference;
  const { pixels, outside } = difference(inspection, saved);
  const order = selected(inspection);
  const expected = { ...reference, comparison: { saved, changedPixels: pixels } };
  assert.ok(pixels.some(Boolean));
  if (name === 'motion' || name === 'hidden') assert.ok(pixels.includes(0));
  const independentlySaved = options.count && selected(project.inspect(target, options));
  if (name === 'automatic') {
    assert.notDeepEqual(order, independentlySaved);
    assert.ok(outside > 0);
  }
  const times = [];
  if (!manualOnly) {
    assert.deepEqual(run.native(), expected);
    if (name === 'hidden') {
      const { comparison, ...single } = expected;
      assert.deepEqual(project.previewControl(target, request, options), single);
      const front = project.previewControl(target, request, { ...options, views: ['front'], compare: true });
      assert.deepEqual(front.comparison.changedPixels, [0]);
      assert.deepEqual(front.inspection.png, front.comparison.saved.png);
      assert.notEqual(front.inspection.report.fingerprint, front.comparison.saved.report.fingerprint);
    }
    const decline = project.proposeControl(target, 'Set unavailable field to 208');
    assert.equal(decline.status, 'declined');
    assert.deepEqual(project.previewControl(target, 'Set unavailable field to 208', { compare: true }), decline);
    for (let i = 0; i < pairs; i++) {
      const pair = {};
      for (const method of i % 2 ? ['native', 'copy'] : ['copy', 'native']) {
        const { value, timing } = measure(run[method]);
        assert.deepEqual(value, method === 'copy' ? reference : expected);
        assert.deepEqual(snapshot(root), initial);
        pair[method] = timing;
      }
      times.push(pair);
    }
  }
  assert.deepEqual(snapshot(root), initial);
  const files = snapshot(path).filter(([, , hash]) => hash).map(([file]) => file);
  const bytes = files.reduce((total, file) => total + statSync(join(path, file)).size, 0);
  rmSync(path, { recursive: true, force: true });
  return { name, proposal, order, independentlySaved, pixels, outside, files: files.length, bytes,
    saved: saved.report.sha256, draft: inspection.report.sha256, times };
}

const [mode, input] = process.argv.slice(2);
const manualOnly = mode === '--manual', pairs = mode === '--check' ? 0 : 6;
assert.ok(process.argv.length <= 4 && (!mode || ['--manual', '--compare', '--check', '--readonly'].includes(mode)));
const memory = () => process.resourceUsage().maxRSS;

// This separate mode opens only real project directories. Verify it under
// Node's permission model with no write access anywhere, including TMPDIR.
if (mode === '--readonly') {
  assert.equal(process.permission?.has('fs.write'), false);
  const { results } = JSON.parse(readFileSync(input, 'utf8'));
  const checks = [];
  for (const [name, source, target, edit, options] of examples) {
    if (source === 'custom') continue;
    const project = openProject(folder(source));
    const request = requestFor(project, target, edit);
    const { inspection, comparison, ...proposal } = project.previewControl(target, request, { ...options, compare: true });
    const row = results.find(result => result.name === name);
    assert.deepEqual(proposal, row.proposal);
    assert.equal(row.draft, inspection.report.sha256);
    assert.equal(row.saved, comparison.saved.report.sha256);
    assert.deepEqual(row.pixels, comparison.changedPixels);
    checks.push(name);
  }
  console.log(JSON.stringify({ node: process.version, writesAllowed: false, checks, maxRssKiB: memory() }));
} else {
  const root = mkdtempSync(join(resolve(input ?? tmpdir()), 'preview-'));
  try {
    const results = examples.map(input => exercise(root, input));
    console.log(JSON.stringify({ node: process.version, mode: mode?.slice(2) ?? 'compare', maxRssKiB: memory(),
      units: ['elapsedMs', 'cpuMs'], results }, null, 2));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
