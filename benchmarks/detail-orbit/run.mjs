// Keep the two fits and both framing passes on one candidate and the same static asset.
import { execFileSync } from 'node:child_process';
import { closeSync, ftruncateSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';
import { composeModel, openProject } from '../../src/api.mjs';
import { graphics } from '../../src/artifacts.mjs';
import { core, hash, loadProject } from '../../src/project.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const inputs = ['waymark/main.rg', 'waymark/flip.rg', 'waymark/riffglass.json', 'waymark/riffglass.lock.json', 'radio.json'];
const read = path => readFileSync(join(root, 'docs/examples', path), 'utf8');
const cases = [
  { id: 'waymark', model: 'Waymark', part: 'crown', width: 320, height: 180, start: 75 },
  { id: 'radio', model: 'Model', part: 'dial', width: 180, height: 320, start: -15 },
  { id: 'shield', model: 'Model', part: 'pair/stud', width: 240, height: 240, start: -15 },
];
const shield = `const studs = merge([
    box(0.14m, 0.17m, 0.04m).at(-0.17m, 0m, 0m),
    box(0.10m, 0.21m, 0.04m).at(0.14m, 0.03m, 0m)
]).namedPart("pair/stud")
const screen = box(1.1m, 0.7m, 0.04m).at(0m, 0m, 0.12m).namedPart("shield")
const Model = merge([studs, screen])
export Model to "model.glb"`;
const margin = 0.12, clearance = 0.05;
const near = (a, b, tolerance = 1e-6) => Math.abs(a - b) <= tolerance;
const match = (a, b) => a?.length === b.length && b.every((v, i) => near(a[i], v));

// Project source faces directly. This avoids trusting the SDK's part filter or ray index.
function project(view, selected, aspect) {
  const { forward, right, up } = graphics.cameraBasis(view);
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity, min = Infinity, max = -Infinity;
  for (const piece of selected) for (const face of graphics.faces(piece)) for (const point of face.points) {
    const offset = point.map((x, i) => x - view.eye[i]);
    const along = axis => offset.reduce((sum, n, i) => sum + n * axis[i], 0);
    const z = along(forward);
    const span = view.mode === 'perspective' ? 2 * z * Math.tan(view.size * Math.PI / 360) : view.size;
    const x = 0.5 + along(right) / (aspect * span), y = 0.5 - along(up) / span;
    min = Math.min(min, z);
    max = Math.max(max, z);
    l = Math.min(l, x);
    t = Math.min(t, y);
    r = Math.max(r, x);
    b = Math.max(b, y);
  }
  return { rect: [l, t, r, b], depth: [min, max], border: Math.min(l, t, 1 - r, 1 - b), area: (r - l) * (b - t) };
}

export function inspectFrame({ id, start, width, height, part }, mesh, light, scene, sample, frame, detail) {
  const { view, objects } = scene;
  const selected = mesh.filter(piece => piece.key === part);
  const bounds = project(view, selected, width / height);
  const boxDistance = Math.min(...mesh.map(piece => Math.hypot(...graphics.bounds([piece]).map(
    ([lo, hi], i) => Math.max(0, lo - view.eye[i], view.eye[i] - hi)))));
  const [x, y, z] = view.eye.map((v, i) => v - view.target[i]);
  const heading = Math.atan2(x, z) * 180 / Math.PI;
  const elevation = Math.atan2(y, Math.hypot(x, z)) * 180 / Math.PI;
  const { flags, close, subject } = sample;
  const { visible, potential, coverage, blockers, extent } = subject ?? {};
  const checks = {
    asset: equal(objects, [{ id: 'product', mesh, position: [0, 0, 0], yaw: 0, scale: 1 }]) && equal(scene.light, light),
    camera: near(heading, start + 10 * frame) && near(elevation, 6),
    subject: Boolean(subject) && selected.length > 0 && sample.frame === frame &&
      !flags.some(f => ['missing', 'missing-part', 'no-camera'].includes(f)),
    clearance: boxDistance >= clearance && close === 0 && !flags.includes('clearance'),
    fit: bounds.border >= margin - 1e-12 && bounds.depth[0] >= clearance - 1e-12 &&
      bounds.depth[1] <= 50000 + 1e-12 && bounds.area > 0 && extent?.outside.length === 0 &&
      match(extent.rect, bounds.rect) && match(extent.depth, bounds.depth) && !flags.includes('margin'),
    rays: Number.isInteger(visible) && Number.isInteger(potential) && visible >= 0 && potential <= 65 * 37 &&
      potential >= visible && near(coverage, visible / (65 * 37)) &&
      blockers?.reduce((n, b) => n + b.count, visible) === potential,
    visibility: id === 'shield' ? selected.length === 2 && potential >= 4 && visible === 0 && flags.includes('blocked') &&
      equal(blockers, [{ object: 'product', part: 'shield', count: potential }]) : !detail || (potential >= 4 && visible > 0),
  };
  return { ...sample, view, bounds, boxDistance, failed: Object.keys(checks).filter(key => !checks[key]) };
}

function median(rows, value) {
  const sorted = rows.map(value).sort((a, b) => a - b);
  return sorted.length === 4 && sorted.every(Number.isFinite) ? (sorted[1] + sorted[2]) / 2 : null;
}

export function score({ id, before, after, whole, detail }) {
  function summarize(rows) {
    return { area: median(rows, row => row.bounds.area), visible: median(rows, row => row.subject?.visible) };
  }
  const a = summarize(whole), b = summarize(detail);
  const gain = a.area > 0 && b.area > 0 ? b.area / a.area : null;
  const complete = [whole, detail].every(rows => rows.length === 4 &&
    rows.every((row, i) => row.frame === i && !row.failed.length));
  const useful = id === 'shield' || (gain >= 2 && a.visible !== null && b.visible > a.visible);
  return { whole: a, detail: b, gain, pass: complete && useful && Boolean(before) && before === after };
}

function measure(spec, dir, result) {
  const { id, model, part, width, height, start } = spec;
  const put = (name, data) => writeFileSync(join(dir, name), data);
  for (const file of ['riffglass.json', 'riffglass.lock.json']) put(file, read('waymark/' + file));
  if (id === 'waymark') put('flip.rg', read('waymark/flip.rg'));
  const source = id === 'waymark' ? read('waymark/main.rg') : id === 'radio' ? composeModel(JSON.parse(read('radio.json'))) : shield;
  put('main.rg', source);
  const digest = () => hash(openProject(dir).modelGlb(model, { editable: true }));
  result.before = digest();
  const args = `1s, yaw = 40deg, start = ${start}deg, elevation = 6deg, aspect = ${width / height}, padding = ${margin}`;
  const edit = `, part = "${part}"`;
  const whole = `${model}.orbit(${args})`, detail = `${model}.orbit(${args}${edit})`;
  result.calls = { whole, detail, extraBytes: Buffer.byteLength(edit) };
  const add = (name, call) => `\nvideo ${name} { sequence [${call}] }\nexport ${name} to "${name}.mp4" at 4fps\n`;
  const combined = source + add('Whole', whole) + add('Detail', detail);
  put('main.rg', combined);
  result.sourceSha256 = hash(combined);
  result.after = digest();
  function inspect(target) {
    const report = openProject(dir).film(target).framing({ size: width + 'x' + height, subject: 'product', part, margin, clearance });
    const grid = width >= height ? [65, 37] : [37, 65];
    if (report.target !== target || report.width !== width || report.height !== height || !equal(report.grid, grid) ||
      report.subject !== 'product' || report.part !== part || report.margin !== margin || report.clearance !== clearance ||
      !equal(report.range, [0, 4]) || report.samples.length !== 4) throw new Error('Unexpected framing metadata for ' + target);
    result.grid = grid;
    return report.samples;
  }
  const samples = [inspect('Whole'), inspect('Detail')];
  const project = loadProject(dir);
  const plan = name => project.plan(project.target(name));
  const mesh = plan(model).value;
  result.pieces = mesh.length;
  result.selected = mesh.filter(piece => piece.key === part).length;
  let light;
  for (const [i, target] of ['Whole', 'Detail'].entries()) {
    const { value, fps } = plan(target), timeline = core.timeline(value);
    const rows = result[target.toLowerCase()] = [];
    for (const [frame, sample] of samples[i].entries()) {
      const scene = timeline.sample(core.frameTime(frame, fps));
      if (i === 0 && frame === 0) light = scene.light;
      rows.push(inspectFrame(spec, mesh, light, scene, sample, frame, i === 1));
    }
  }
  result.summary = score(result);
}

function run(path) {
  if (process.argv.length !== 3) throw new Error('Supply one fresh JSON output path.');
  const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], { cwd: root, encoding: 'utf8' }).trim();
  const candidate = git('rev-parse', 'HEAD');
  if (git('status', '--porcelain', '--untracked-files=all')) throw new Error('Run the study from a clean checkout.');
  const assets = Object.fromEntries(inputs.map(p => [p, hash(read(p))]));
  if (hash(JSON.stringify(assets)) !== '08e2343dc778142e06e64c81096bd8b8b335c81f1c962fa4ebb5c3ff2696e3ad') throw new Error('Study inputs changed.');
  const report = { candidate, node: process.version, assets, runner: hash(readFileSync(new URL(import.meta.url))),
    protocol: hash(readFileSync(new URL('PROTOCOL.md', import.meta.url))), lock: hash(readFileSync(join(root, 'package-lock.json'))),
    margin, clearance, cases: [], pass: false };
  const fd = openSync(path, 'wx');
  // Preserve completed cases if a later one exhausts the process budget.
  const save = () => ftruncateSync(fd, writeSync(fd, JSON.stringify(report, null, 2) + '\n', 0));
  try {
    for (const spec of cases) {
      const result = { ...spec };
      report.cases.push(result);
      save();
      const dir = mkdtempSync(join(tmpdir(), 'riffglass-detail-'));
      try {
        measure(spec, dir, result);
      } catch (error) {
        result.error = { code: error.code, message: error.message };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    report.pass = report.cases.every(c => c.summary?.pass);
    if (!report.pass) process.exitCode = 1;
  } finally {
    save();
    closeSync(fd);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run(process.argv[2]);
