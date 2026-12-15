// Native preview against native preview. Use two separate, trusted SDK roots.
// Run with: node benchmarks/preview-plan.mjs BASE_ROOT CANDIDATE_ROOT
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
const evidence = new URL('../docs/benchmarks/preview-control/results.json', import.meta.url);
const reference = JSON.parse(readFileSync(evidence, 'utf8')).results;

async function child(root, customProject) {
  assert.equal(process.permission.has('fs.write'), false);
  const { openProject } = await import(pathToFileURL(join(root, 'src/api.mjs')));
  function exercise([name, source, target, edit, options], i) {
    const project = openProject(source === 'custom' ? customProject : join(root, source));
    const request = requestFor(project, target, edit);
    const run = () => project.previewControl(target, request, { ...options, compare: true });
    function verify({ inspection, comparison, ...proposal }) {
      const row = reference[i];
      assert.equal(row.name, name);
      assert.deepEqual(proposal, row.proposal);
      assert.deepEqual(selected(inspection), row.order);
      assert.deepEqual(selected(comparison.saved), row.order);
      assert.deepEqual(comparison.changedPixels, row.pixels);
      assert.equal(digest(inspection.png), row.draft);
      assert.equal(digest(comparison.saved.png), row.saved);
      // project.mjs is part of the engine fingerprint. Compare all other
      // report fields across revisions as well as the complete image hashes.
      return digest(JSON.stringify([inspection.report, comparison.saved.report],
        (key, value) => key === 'fingerprint' ? undefined : value));
    }
    const hash = verify(run());
    global.gc();
    const start = process.cpuUsage(), clock = performance.now();
    const result = run();
    const elapsed = performance.now() - clock, { user, system } = process.cpuUsage(start);
    assert.equal(verify(result), hash);
    return { name, hash, elapsedMs: +elapsed.toFixed(3), cpuMs: (user + system) / 1000 };
  }
  const rows = examples.map(exercise);
  console.log(JSON.stringify({ rows, maxRssKiB: process.resourceUsage().maxRSS }));
}

if (process.argv[2] === '--child') {
  await child(process.argv[3], process.argv[4]);
} else {
  assert.equal(process.argv.length, 4, 'Supply base and candidate checkout roots.');
  const roots = { base: resolve(process.argv[2]), candidate: resolve(process.argv[3]) };
  const source = path => Object.fromEntries(['api', 'project', 'control-preview', 'inspection'].map(name =>
    [name, digest(readFileSync(join(path, 'src', name + '.mjs')))]));
  const flags = ['--max-old-space-size=55', '--max-semi-space-size=2', '--expose-gc', '--permission', '--allow-fs-read=*'];
  const result = { node: process.version, flags, runner: digest(readFileSync(script)), reference: digest(readFileSync(evidence)),
    base: source(roots.base), candidate: source(roots.candidate), reports: null, pairs: [] };
  const project = mkdtempSync(join(tmpdir(), 'preview-plan-'));
  try {
    cpSync(join(roots.base, 'templates/asset'), project, { recursive: true });
    writeFileSync(join(project, 'main.rg'), custom);
    writeFileSync(join(project, 'finish.rg'), '// 🎨\npub const tint: String = control("#233748", label = "Rear color")\n');
    for (let i = 0; i < 8; i++) {
      const pair = {};
      for (const key of i % 2 ? ['candidate', 'base'] : ['base', 'candidate']) {
        const child = spawnSync(process.execPath, [...flags, script, '--child', roots[key], project],
          { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } });
        assert.equal(child.status, 0, child.stderr || String(child.error ?? child.signal));
        const { rows, maxRssKiB } = JSON.parse(child.stdout);
        const reports = Object.fromEntries(rows.map(row => [row.name, row.hash]));
        result.reports ??= reports;
        assert.deepEqual(reports, result.reports);
        const time = field => Object.fromEntries(rows.map(row => [row.name, row[field]]));
        pair[key] = { maxRssKiB, elapsedMs: time('elapsedMs'), cpuMs: time('cpuMs') };
      }
      result.pairs.push(pair);
    }
    assert.deepEqual(source(roots.base), result.base);
    assert.deepEqual(source(roots.candidate), result.candidate);
    console.log(JSON.stringify(result, null, 2));
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}
