// node benchmarks/workshop.mjs [--blender blender] [--runs 3] [--edits] [--tokens DIR]
// Time complete local builds, keeping independent importer checks outside the clock.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { arch, availableParallelism, cpus, platform, release, tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Box3, REVISION, Vector3 } from 'three';
import validator from 'gltf-validator';
import { build, capture, render, replay } from '../src/jobs.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { spliceSource } from '../src/mcp/source-edit.mjs';
import { composeModel } from '../src/model-plan.mjs';
import { controlInput, patchInput } from '../src/workspace-input.mjs';
import { hash, loadProject, version } from '../src/project.mjs';

const { values } = parseArgs({ options: {
  blender: { type: 'string' }, runs: { type: 'string', default: '3' }, edits: { type: 'boolean' }, tokens: { type: 'string' },
} });
const runs = Number(values.runs);
if (!Number.isSafeInteger(runs) || runs < 1 || runs > 30) throw new Error('Use --runs 1 to 30.');
const source = new URL('../docs/examples/workshop/', import.meta.url);
const main = readFileSync(new URL('main.rg', source), 'utf8');
const repo = fileURLToPath(new URL('../', import.meta.url));
function filesIn(folder, accept) {
  const list = readdirSync(folder, { recursive: true })
    .filter(path => !path.startsWith('build' + sep) && accept.test(path) && statSync(join(folder, path)).isFile()).sort();
  return Object.fromEntries(list.map(path => [path.replaceAll(sep, '/'), hash(readFileSync(join(folder, path)))]));
}
const git = args => {
  try { return execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return null; }
};
const projectFiles = () => filesIn(fileURLToPath(source), /(?:\.rg|organizer\.json|tour\.json|riffglass(?:\.lock)?\.json)$/);
const sources = projectFiles();
function boundError(a, b) {
  return Math.max(...a.flat().map((v, i) => Math.abs(v - b.flat()[i])));
}
const engineHash = () => hash(JSON.stringify(filesIn(join(repo, 'src'), /\.(mjs|css|html|wgsl|glsl)$/)));
const changes = git(['status', '--porcelain', '--', 'src', 'benchmarks/workshop.mjs', 'docs/examples/workshop']);
const report = {
  checkout: git(['rev-parse', 'HEAD']),
  sourceChanges: changes === null ? null : changes.length > 0,
  sourceSha256: hash(JSON.stringify(sources)), dependenciesSha256: hash(readFileSync(join(repo, 'package-lock.json'))),
  sources, toolchain: version, engineSha256: engineHash(), benchmarkSha256: hash(readFileSync(new URL(import.meta.url))),
  host: { node: process.version, os: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model, availableParallelism: availableParallelism() },
  operation: 'Project load and five GLBs with collision files and sprite atlases, then cache check. Gallery builds and replays separately.',
  settings: { compact: { fine: false, grouped: true }, default: { fine: true, grouped: false } },
  three: REVISION, validator: validator.version(), runs, profiles: [],
};

const temp = mkdtempSync(join(tmpdir(), 'riffglass-workshop-'));

function copyProject(id) {
  const root = join(temp, id);
  cpSync(source, root, {
    recursive: true, filter: p => basename(p) !== 'build' &&
      (statSync(p).isDirectory() || /\.rg$|tour\.json$|riffglass(?:\.lock)?\.json$/.test(p)),
  });
  return root;
}

const clock = () => ({ wall: performance.now(), cpu: process.cpuUsage() });
function elapsed(start, end) {
  const round = value => Math.round(value * 10) / 10;
  const cpu = end.cpu.user + end.cpu.system - start.cpu.user - start.cpu.system;
  return { wallMs: round(end.wall - start.wall), cpuMs: round(cpu / 1000) };
}

async function inspect(root, files) {
  const results = [];
  for (const { target, output, manifest } of files) {
    const bytes = readFileSync(join(root, output));
    const { issues, info } = await validator.validateBytes(bytes);
    assert.equal(issues.numErrors + issues.numWarnings + issues.numInfos, 0, JSON.stringify(issues.messages));
    const { asset } = JSON.parse(readFileSync(join(root, manifest)));
    assert.equal(info.totalTriangleCount, asset.triangles);
    const { scene, animations } = await new GLTFLoader().parseAsync(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
    const draws = [];
    scene.traverse(o => { if (o.isMesh) draws.push(o); });
    const keys = new Set(draws.map(o => o.material.userData.riffglassPart));
    assert.deepEqual(keys, new Set(asset.parts.map(p => p.key)));
    const box = new Box3();
    const point = new Vector3();
    scene.updateMatrixWorld(true);
    for (const o of draws) {
      const { position } = o.geometry.attributes;
      for (const index of o.geometry.index.array) box.expandByPoint(point.fromBufferAttribute(position, index).applyMatrix4(o.matrixWorld));
    }
    const bounds = box.min.toArray().map((v, i) => [v, box.max.getComponent(i)]);
    const threeErrorMeters = boundError(asset.bounds, bounds);
    assert.ok(threeErrorMeters < 1e-6);
    const triangles = draws.reduce((sum, o) => sum + o.geometry.index.count / 3, 0);
    assert.equal(triangles, asset.triangles);
    assert.equal(animations.length, Number(target === 'Cabinet'));
    results.push({
      target, triangles, primitives: draws.length, namedParts: keys.size, pieces: asset.pieces,
      bytes: bytes.length, sha256: hash(bytes), bounds: asset.bounds, threeErrorMeters,
      validator: { errors: issues.numErrors, warnings: issues.numWarnings, infos: issues.numInfos },
    });
  }
  return results;
}

function profile(title, compact, run) {
  const root = copyProject(title + run);
  const entry = compact ? main.replace('fine: Bool = control(true', 'fine: Bool = control(false')
    .replace('grouped: Bool = control(false', 'grouped: Bool = control(true') : main;
  const start = clock();
  const project = loadProject(root, new Map(), { overlay: new Map([['main.rg', entry]]) });
  const targets = [...project.program.exports.values()].filter(t => t.type === 'Mesh');
  const files = targets.map(t => build(project, t));
  const written = clock();
  const reused = targets.map(t => build(project, t));
  const end = clock();
  assert.equal(targets.length, 5);
  assert.ok(files.every(row => !row.cached) && reused.every(row => row.cached));
  return { root, files, elapsed: { build: elapsed(start, written), cached: elapsed(written, end) } };
}

// Time a fixed script separately from mesh export and from live display.
function gallery(run) {
  const root = copyProject('gallery' + run);
  const start = clock();
  const project = loadProject(root);
  const page = build(project, project.target('Gallery'));
  const built = clock();
  const tour = capture(project, 'Gallery', 'takes/tour.take', undefined, 'tour.json', { compact: true });
  const recorded = clock();
  const check = replay(loadProject(root), 'Gallery', tour.replay);
  const verified = clock();
  assert.equal(check.ticks, 150);
  const bytes = readFileSync(join(root, page.output));
  return {
    htmlBytes: bytes.length, htmlSha256: hash(bytes), ticks: check.ticks, digest: check.digest,
    takeBytes: statSync(join(root, tour.output)).size, takeSha256: tour.content,
    elapsed: { package: elapsed(start, built), capture: elapsed(built, recorded), replay: elapsed(recorded, verified) },
  };
}

// Byte and token counts cover only these exact inputs, excluding the tool
// schemas, discovery calls, results, retries and the rest of a conversation.
function measure(home) {
  let tokenizer;
  if (home) {
    const require = createRequire(resolve(home, 'package.json'));
    const path = resolve(home, 'node_modules/js-tiktoken/package.json');
    assert.equal(JSON.parse(readFileSync(path)).version, '1.0.21');
    tokenizer = require('js-tiktoken').getEncoding('o200k_base');
  }
  return value => {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return { bytes: Buffer.byteLength(text), ...(tokenizer && { tokens: tokenizer.encode(text, [], []).length }) };
  };
}

function organizer(size) {
  const plan = readFileSync(new URL('organizer.json', source), 'utf8');
  const program = composeModel(JSON.parse(plan));
  return { plan: size(plan), source: size(program), sha256: hash(program) };
}

const previews = {
  Workshop: { size: '128x96', frame: 0 },
  AfterHours: { size: '160x90', frame: 42 },
};

// Check actual output reuse. Hash the GLBs, standalone game and two
// representative frames outside the timers.
function outputs(root, previous = {}) {
  const start = clock();
  const project = loadProject(root);
  const compiled = clock();
  const files = [];
  for (const target of project.program.exports.values()) {
    if (target.type === 'Video') continue;
    const { output, cached } = build(project, target);
    files.push({ name: target.name, output, cached });
  }
  const built = clock();
  for (const [name, options] of Object.entries(previews)) {
    const { output, reusedFrames } = render(project, project.target(name), options);
    files.push({ name, output, cached: reusedFrames === 1 });
  }
  const finished = clock();
  const hashes = {};
  for (const { name, output, cached } of files) {
    hashes[name] = hash(readFileSync(join(root, output)));
    assert.equal(cached, hashes[name] === previous[name], name + ' reuse and hash disagree');
  }
  const rebuilt = files.filter(o => !o.cached).map(o => o.name).sort();
  return { rebuilt, hashes, elapsed: {
    load: elapsed(start, compiled), build: elapsed(compiled, built), pictures: elapsed(built, finished),
  } };
}

// Apply the same checked edits as a client. Compare each incremental
// result to a fresh build of exactly the edited source in a new folder.
function revisions(size) {
  const root = copyProject('edits');
  const service = projectService(root);
  const target = 'Workshop';
  const path = 'main.rg';
  const initial = outputs(root);
  assert.equal(initial.rebuilt.length, 8);
  let previous = initial.hashes;
  const history = [];
  for (const [request, key, value, expect] of [
    ['Change the lamp enamel to cobalt.', 'lacquer', '#204db2', ['Lamp', 'Workshop']],
    ['Shuffle the pencils with seed 792.', 'seed', 792, ['Cup', 'Workshop']],
    ['Leave the top drawer 84% open.', 'opening', 0.84, ['Workshop']],
  ]) {
    const before = service.source(path);
    const id = path + '#' + key;
    const started = clock();
    const { fingerprint, controls } = service.inspect(target);
    const { sha256: expectedSha256 } = controls.find(control => control.id === id);
    const args = { target, id, value, expectedSha256, fingerprint };
    const { details } = service.editControl({ ...args, apply: true });
    const checked = clock();
    assert.ok(details.applied);
    const text = service.source(path).text;
    const replacement = { path, target, mode: 'file', text, expectedSha256 };
    controlInput.parse(args);
    patchInput.parse(replacement);
    assert.equal(spliceSource(before, replacement), text);
    const freshRoot = copyProject(key);
    writeFileSync(join(freshRoot, path), text);
    const first = history.length % 2 === 0;
    const reuse = () => outputs(root, previous);
    const rebuild = () => outputs(freshRoot);
    let incremental, fresh;
    if (first) {
      incremental = reuse();
      fresh = rebuild();
    } else {
      fresh = rebuild();
      incremental = reuse();
    }
    assert.deepEqual(incremental.hashes, fresh.hashes);
    assert.deepEqual(incremental.rebuilt, expect);
    assert.equal(fresh.rebuilt.length, 8);
    history.push({
      request, args, mainSha256: hash(text), control: size(args), replacement: size(replacement),
      inspectAndApply: elapsed(started, checked), incrementalFirst: first, ...incremental, fresh: fresh.elapsed,
    });
    previous = incremental.hashes;
  }
  return { renderer: 'software', previews, initial, history };
}

function blender(root, models) {
  // Isolate Blender's preferences and disable auto-execution from project files.
  const output = execFileSync(values.blender, [
    '--background', '--factory-startup', '--disable-autoexec', '-t', '1', '--python-exit-code', '1',
    '--python-expr', `
import bpy, json, pathlib, sys
root = pathlib.Path(sys.argv[sys.argv.index("--") + 1]) / "build"
rows = []
for file in sorted(root.glob("*.glb")):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    assert bpy.ops.import_scene.gltf(filepath=str(file)) == {"FINISHED"}
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    assert len(meshes) == 1
    obj = meshes[0]
    mesh = obj.data
    keys = {m["riffglassPart"] for m in mesh.materials}
    mesh.calc_loop_triangles()
    row = {"target": obj.name, "triangles": len(mesh.loop_triangles), "namedParts": len(keys)}
    # Convert Blender's Z-up coordinates back to glTF's Y-up.
    points = [obj.matrix_world @ v.co for v in mesh.vertices]
    axes = ([p.x for p in points], [p.z for p in points], [-p.y for p in points])
    row["bounds"] = [[min(values), max(values)] for values in axes]
    if file.stem == "cabinet":
        slide = mesh.shape_keys.key_blocks["slide"]
        assert mesh.shape_keys.animation_data.action
        weights = []
        for t in (0, 0.25, 0.5, 0.75, 1):
            frame = t * 0.6 * bpy.context.scene.render.fps
            bpy.context.scene.frame_set(int(frame), subframe=frame-int(frame))
            weights.append(slide.value)
            assert abs(slide.value - t*t*(3-2*t)) < 0.0001
        row["slide"] = weights
    if file.stem == "cup":
        colors = mesh.color_attributes[0]
        row["colors"] = [colors.data_type, colors.domain]
        if "pencils" in keys:
            palette = set()
            for face in mesh.polygons:
                if mesh.materials[face.material_index]["riffglassPart"] == "pencils":
                    for slot in face.loop_indices:
                        index = slot if colors.domain == "CORNER" else mesh.loops[slot].vertex_index
                        rgb = colors.data[index].color_srgb
                        palette.add("".join("%02x" % round(v*255) for v in rgb[:3]))
            row["palette"] = sorted(palette)
    rows.append(row)
print("WORKSHOP " + json.dumps({"version": bpy.app.version_string, "models": rows}))
`, '--', root,
  ], { encoding: 'utf8', env: { ...process.env, BLENDER_USER_RESOURCES: join(temp, 'blender') } });
  const result = JSON.parse(output.split('\n').find(line => line.startsWith('WORKSHOP ')).slice(9));
  assert.equal(result.models.length, models.length);
  for (const model of models) {
    const match = result.models.find(row => row.target === model.target);
    assert.equal(match.triangles, model.triangles);
    assert.equal(match.namedParts, model.namedParts);
    match.blenderErrorMeters = boundError(model.bounds, match.bounds);
    assert.ok(match.blenderErrorMeters < 1e-6);
    delete match.bounds;
    if (model.target === 'Cup' && model.namedParts === 2) {
      assert.deepEqual(match.palette, ['13756b', '243450', '27222c', 'd53b29', 'e2ad62', 'e6be87', 'f6a30c', 'f7d79e']);
    }
  }
  return result;
}

try {
  const series = { default: [], compact: [] };
  for (let i = 0; i < runs; i++) {
    for (const compact of i % 2 ? [true, false] : [false, true]) {
      const title = compact ? 'compact' : 'default';
      series[title].push(profile(title, compact, i));
    }
  }
  for (const [title, trials] of Object.entries(series)) {
    const { root, files } = trials[0];
    const models = await inspect(root, files);
    for (const trial of trials.slice(1)) for (const { target, output } of trial.files) {
      assert.equal(hash(readFileSync(join(trial.root, output))), models.find(m => m.target === target).sha256);
    }
    const totals = Object.fromEntries(['triangles', 'primitives', 'bytes']
      .map(key => [key, models.reduce((n, model) => n + model[key], 0)]));
    assert.equal(totals.primitives, title === 'compact' ? 50 : 86);
    report.profiles.push({ title, models, totals, elapsed: trials.map(t => t.elapsed),
      ...(values.blender && { blender: blender(root, models) }) });
  }
  const { elapsed: first, ...galleryData } = gallery(0);
  report.gallery = { ...galleryData, elapsed: [first] };
  for (let i = 1; i < runs; i++) {
    const { elapsed, ...data } = gallery(i);
    assert.deepEqual(data, galleryData);
    report.gallery.elapsed.push(elapsed);
  }
  const size = measure(values.tokens);
  report.tokenizer = values.tokens ? 'js-tiktoken@1.0.21/o200k_base' : null;
  report.organizer = organizer(size);
  if (values.edits) report.edits = revisions(size);
  report.engineUnchanged = engineHash() === report.engineSha256;
  assert.deepEqual(projectFiles(), sources);
  report.nodePeakRssKiB = process.resourceUsage().maxRSS;
  console.log(JSON.stringify(report, null, 2));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
