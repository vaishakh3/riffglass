// Four trusted SDK roots. See docs/benchmarks/preview-control/PHASES.md.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, release, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
const script = fileURLToPath(import.meta.url);
const fixture = new URL('../docs/benchmarks/preview-control/results.json', import.meta.url);
const baseline = 'a58475ae79a7b26e72fed00e16c3053b5a4c5e29';
const arms = ['base', 'bvh', 'normals', 'both'];
const map = (names, value) => Object.fromEntries(names.map(name => [name, value(name)]));
const hash = object => digest(JSON.stringify(object));

// Williams square. Each arm takes every position, with each target order, once.
export const schedule = Array.from({ length: 8 }, (_, i) => ({
  order: [0, 1, 3, 2].map(offset => arms[(i + offset) % 4]),
  targets: i % 2 === Number(i >= 4) ? ['glaze', 'posts'] : ['posts', 'glaze'],
}));

export function sources(root) {
  const dirs = ['src', 'kernels', 'templates/asset', 'templates/motion', 'docs/examples/workshop'];
  const files = ['package.json', 'package-lock.json'];
  for (const dir of dirs) {
    for (const path of readdirSync(join(root, dir), { recursive: true })) {
      const file = join(dir, path);
      const stat = lstatSync(join(root, file));
      if (stat.isDirectory()) continue;
      assert.ok(stat.isFile(), file);
      files.push(file);
    }
  }
  const { 'src/ray-index.mjs': bvh, 'src/graphics.mjs': normals, ...shared } =
    map(files.sort(), file => digest(readFileSync(join(root, file))));
  return { shared: hash(shared), bvh, normals };
}

export const frozen = {
  shared: 'fc46640cebe8b2077dc369c75c22dda496dcf950f449bb0cb46dee1503257b77',
  bvh: '9b2d034aa50c47522a2552a83715bba0dc8a0207ad82dc647d30a5846a449562',
  normals: '597154c9926145693d2ded7ed94ea52b0581c61b47cee0b863d3f64818354b5a',
};

export function checkSources({ base, bvh, normals, both }) {
  assert.deepEqual(base, frozen, 'Use a clean ' + baseline + ' archive.');
  for (const edited of [bvh.bvh, normals.normals]) assert.match(edited, /^[0-9a-f]{64}$/);
  assert.notEqual(bvh.bvh, base.bvh);
  assert.notEqual(normals.normals, base.normals);
  assert.deepEqual(bvh, { ...base, bvh: bvh.bvh });
  assert.deepEqual(normals, { ...base, normals: normals.normals });
  assert.deepEqual(both, { ...base, bvh: bvh.bvh, normals: normals.normals });
}

export function verify({ inspection, comparison, ...proposal }, row) {
  assert.deepEqual(proposal, row.proposal);
  assert.deepEqual(selected(inspection), row.order);
  assert.deepEqual(selected(comparison.saved), row.order);
  assert.deepEqual(comparison.changedPixels, row.pixels);
  assert.equal(digest(inspection.png), row.draft);
  assert.equal(digest(comparison.saved.png), row.saved);
  const reports = [inspection.report, comparison.saved.report];
  return { full: hash(reports), comparable: hash(reports.map(({ fingerprint, ...fields }) => {
    assert.match(fingerprint, /^[0-9a-f]{64}$/);
    return fields;
  })) };
}

async function child(root, customProject, ...targets) {
  assert.equal(process.permission.has('fs.write'), false);
  const { openProject } = await import(pathToFileURL(join(root, 'src/api.mjs')));
  const reference = JSON.parse(readFileSync(fixture, 'utf8')).results;
  const rows = {}, reports = {};
  let timedPeakKiB;
  for (const name of [...targets, 'motion', 'automatic', 'hidden']) {
    const [, source, target, edit, options] = examples.find(([id]) => id === name);
    const row = reference.find(row => row.name === name);
    const project = openProject(source === 'custom' ? customProject : join(root, source));
    const request = requestFor(project, target, edit);
    const run = () => project.previewControl(target, request, { ...options, compare: true });
    reports[name] = verify(run(), row);
    if (!targets.includes(name)) continue;
    global.gc();
    const start = process.cpuUsage(), clock = performance.now();
    const result = run();
    const elapsedMs = performance.now() - clock, { user, system } = process.cpuUsage(start);
    rows[name] = { elapsedMs, cpuMs: (user + system) / 1000 };
    assert.deepEqual(verify(result, row), reports[name]);
    timedPeakKiB = process.resourceUsage().maxRSS;
  }
  console.log(JSON.stringify({ rows, reports, timedPeakKiB, maxRssKiB: process.resourceUsage().maxRSS }));
}

export function paired(values) {
  const sorted = [...values].sort((a, b) => a - b);
  assert.ok(sorted.length === schedule.length && sorted.every(n => n > 0 && Number.isFinite(n)));
  const mid = sorted.length / 2, middle = [sorted[mid - 1], sorted[mid]];
  return {
    pairs: sorted.length, wins: sorted.filter(n => n < 1).length, ties: sorted.filter(n => n === 1).length,
    median: (middle[0] + middle[1]) / 2, range: [sorted[0], sorted.at(-1)], leaveOneOutRange: middle,
  };
}

export function ratios(blocks) {
  const contrasts = ['bvh/base', 'normals/base', 'both/base', 'both/bvh', 'both/normals'];
  return map(['glaze', 'posts'], name => map(['cpuMs', 'elapsedMs'], metric => map(contrasts, contrast => {
    const [a, b] = contrast.split('/');
    return paired(blocks.map(({ samples }) => samples[a].rows[name][metric] / samples[b].rows[name][metric]));
  })));
}

function main(paths) {
  const checkOnly = paths[0] === '--check-inputs';
  if (checkOnly) paths.shift();
  assert.equal(paths.length, 4, 'Supply BASE BVH NORMALS BOTH checkout roots.');
  const roots = Object.fromEntries(arms.map((arm, i) => [arm, resolve(paths[i])]));
  const capture = () => ({
    runner: digest(readFileSync(script)), reference: digest(readFileSync(fixture)),
    sources: map(arms, key => sources(roots[key])),
  });
  const proof = capture();
  checkSources(proof.sources);
  assert.equal(proof.reference, 'd40810fe1f5f94684a9dc6702c09706073378f6742348b2f1acbe66fc3fb2ad7');
  const affinity = readFileSync('/proc/self/status', 'utf8').match(/^Cpus_allowed_list:\s*(.+)$/m)[1];
  assert.match(affinity, /^\d+$/, 'Pin one logical CPU with taskset.');
  const flags = ['--max-old-space-size=100', '--max-semi-space-size=4', '--v8-pool-size=1',
    '--expose-gc', '--permission', '--allow-fs-read=*'];
  const env = { NODE_OPTIONS: '', NODE_DISABLE_COMPILE_CACHE: '1',
    OMP_NUM_THREADS: '1', OPENBLAS_NUM_THREADS: '1', MKL_NUM_THREADS: '1', LP_NUM_THREADS: '1' };
  const processors = cpus();
  const host = { node: process.version, v8: process.versions.v8, arch: process.arch, release: release(),
    cpu: processors[Number(affinity)]?.model ?? processors[0]?.model, affinity, flags, env };
  if (checkOnly) return console.log(JSON.stringify({ baseline, ...proof, host }, null, 2));
  const result = { baseline, ...proof, host, reports: null, fullReports: {}, blocks: [] };
  const project = mkdtempSync(join(tmpdir(), 'preview-phases-'));
  try {
    cpSync(join(roots.base, 'templates/asset'), project, { recursive: true });
    writeFileSync(join(project, 'main.rg'), custom);
    writeFileSync(join(project, 'finish.rg'), '// 🎨\npub const tint: String = control("#233748", label = "Rear color")\n');
    for (const { order, targets } of schedule) {
      const samples = map(order, key => {
        const p = spawnSync(process.execPath, [...flags, script, '--child', roots[key], project, ...targets],
          { encoding: 'utf8', env: { ...process.env, ...env } });
        assert.equal(p.status, 0, p.stderr || String(p.error ?? p.signal));
        const { reports, ...sample } = JSON.parse(p.stdout);
        const comparable = map(Object.keys(reports), name => reports[name].comparable);
        const full = map(Object.keys(reports), name => reports[name].full);
        result.reports ??= comparable;
        result.fullReports[key] ??= full;
        assert.deepEqual(comparable, result.reports);
        assert.deepEqual(full, result.fullReports[key]);
        return sample;
      });
      result.blocks.push({ order, targets, samples });
    }
    assert.deepEqual(capture(), proof);
    result.ratios = ratios(result.blocks);
    console.log(JSON.stringify(result, null, 2));
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}

if (process.argv[1] === script) {
  if (process.argv[2] === '--child') await child(...process.argv.slice(3));
  else main(process.argv.slice(2));
}
