// Hand-checked bindings independent of partSheet, in no particular order.
// The ID arm receives only controlSheet. The annotation arm gets this map.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { openProject } from 'riffglass';
import { compile, reachable } from '../../../src/compiler.mjs';
import { pngPixels } from '../../../src/png-input.mjs';
import { core, hash } from '../../../src/project.mjs';
import { verifyModel } from '../judge.mjs';
import { scoreTransfer } from '../transfer.mjs';

const bindings = {
  Freight: {
    signalLine: ['signal', 'y'], signalHeight: ['signal', 'height'], signalCenter: ['signal', 'x'],
    intakeLeft: ['inbound', 'x'], intakeFinish: ['inbound', 'color'], intakeSpan: ['inbound', 'width'],
    drumRadius: ['drum', 'radius'], drumFront: ['drum', 'z'],
    caseDepth: ['outbound', 'depth'], returnFinish: ['outbound', 'color'], caseFront: ['outbound', 'z'],
  },
  Wayfinder: {
    footing: ['foot', 'radius'], harborOffset: ['quay', 'x'], upperSpan: ['quay', 'width'],
    harborTint: ['quay', 'color'], lowerSpan: ['garden', 'width'], parkOffset: ['garden', 'x'],
    parkTint: ['garden', 'color'], faceHeight: ['museum', 'height'], middleLine: ['museum', 'y'],
    sideReach: ['alley', 'z'], sideLength: ['alley', 'depth'],
  },
};
export const targets = Object.keys(bindings);
const path = 'main.rg';
const views = { size: '224x192', views: ['front', 'quarter', 'high', 'right'] };
const build = text => compile(path, () => text);

async function withProject(target, source, check) {
  const dir = mkdtempSync(join(tmpdir(), 'rg-fields-'));
  try {
    const files = {
      [path]: source,
      'riffglass.json': JSON.stringify({ format: 1, language: '0.1', name: target, entry: path }),
      'riffglass.lock.json': readFileSync(new URL('../../../templates/asset/riffglass.lock.json', import.meta.url)),
    };
    for (const [file, value] of Object.entries(files)) writeFileSync(join(dir, file), value, { flag: 'wx' });
    const result = await check(openProject(dir));
    assert.deepEqual(readdirSync(dir).sort(), Object.keys(files).sort());
    for (const [file, value] of Object.entries(files)) assert.equal(hash(readFileSync(join(dir, file))), hash(value));
    return result;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function graph(target, source) {
  const program = build(source), values = {}, targets = {}, meshes = {};
  for (const [name, item] of program.exports) {
    const deps = reachable(program, item.id, item.settings);
    meshes[name] = core.createEvaluator([...deps]).evaluate(item.id);
    for (const [id, decl] of deps) {
      if (!decl.control) continue;
      values[id] = decl.control.value;
      (targets[id] ??= []).push(name);
    }
  }
  for (const names of Object.values(targets)) names.sort();
  return { target, source, path, sha256: hash(source), build, program, values, targets, meshes };
}

function sheets(project, sdk, table = bindings[project.target]) {
  const { target, values, targets } = project;
  const typed = sdk.controlSheet(target), part = sdk.partSheet(target);
  const ids = typed.rows.map(([id]) => id);
  assert.deepEqual(ids.sort(), Object.keys(table).map(name => path + '#' + name).sort());
  const fields = typed.rows.map(([id, type, value, options]) => {
    const name = id.slice(path.length + 1), [key, field] = table[name];
    assert.equal(type, field === 'color' ? 'String' : 'Length');
    assert.equal(value, values[id]);
    assert.deepEqual([target, ...(options.also ?? [])].sort(), targets[id]);
    return { id, name, key, field, value, range: options.range ?? null, also: options.also ?? [] };
  });
  const rows = fields.map(({ key, field, value, range, also }) => [key, field, value, range, also]);
  const sorted = list => list.toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  assert.deepEqual(sorted(part.rows), sorted(rows), 'sheets disagree on the offered fields');
  assert.equal(part.unit, 'm');
  assert.notEqual(part.sheetRevision, typed.sheetRevision);
  const annotated = { ...typed, columns: [...typed.columns, 'binding'],
    rows: typed.rows.map((row, i) => [...row, [fields[i].key, fields[i].field]]) };
  return { fields, sheets: { typed, annotated, part } };
}

async function exportsFor(sdk, project) {
  const report = {};
  for (const [name, mesh] of Object.entries(project.meshes)) {
    report[name] = await verifyModel(sdk.modelGlb(name, { editable: true }), mesh);
  }
  return report;
}

export async function asset(target) {
  assert.ok(targets.includes(target));
  const source = readFileSync(new URL(target + '.rg', import.meta.url), 'utf8');
  return assetFromSource(target, source);
}

// A separately frozen study may supply its own independently written
// binding map. Use that same map when reopening a changed project.
export async function assetFromSource(target, source, table) {
  return withProject(target, source, async sdk => {
    const project = graph(target, source);
    return { ...project, ...(table && { table }), ...sheets(project, sdk, table), sdk, glbs: await exportsFor(sdk, project) };
  });
}

// The public change count excludes label bands. Recompute from both PNGs.
function changedPixels(a, b) {
  const decode = ({ png, report }) => pngPixels(png, report.width, report.height);
  const before = decode(a), after = decode(b);
  const { width, tile, tiles } = a.report;
  return tiles.map(({ x, y }) => {
    let count = 0;
    for (let j = y; j < y + tile.height; j++) for (let i = x; i < x + tile.width; i++) {
      const offset = 4 * (j * width + i);
      if (before.readUInt32LE(offset) !== after.readUInt32LE(offset)) count++;
    }
    return count;
  });
}

function delta(base, next, { key, field, id }, value) {
  for (const [target, mesh] of Object.entries(base.meshes)) {
    const changed = next.meshes[target], affected = base.targets[id].includes(target);
    assert.deepEqual(mesh.map(p => p.key), changed.map(p => p.key));
    assert.equal(mesh.filter(p => p.key === key).length, Number(affected));
    for (const [i, p] of mesh.entries()) {
      const q = changed[i];
      if (p.key !== key) {
        assert.ok(isDeepStrictEqual(p, q), 'collateral mesh edit');
        continue;
      }
      const center = [...p.center], size = [...p.size];
      if (field === 'radius') size[0] = size[2] = 2 * value;
      else if (field.length === 1) center['xyz'.indexOf(field)] = value;
      else if (field !== 'color') size[['width', 'height', 'depth'].indexOf(field)] = value;
      assert.equal(q.color.toLowerCase(), (field === 'color' ? value : p.color).toLowerCase());
      assert.ok([...center, ...size].every((v, j) => Math.abs(v - [...q.center, ...q.size][j]) <= 1e-9));
      assert.ok(!isDeepStrictEqual(p, q), 'unchanged selection');
      if (field === 'color') assert.ok(isDeepStrictEqual({ ...p, color: q.color }, q), 'paint moved geometry');
    }
  }
}

export async function checkEdit(base, request, proposal, expected) {
  const { target, source } = base;
  const { name, id, value, after, offset, before } = proposal;
  const binding = base.fields.find(f => f.key === expected.part && f.field === expected.field);
  assert.equal(id, binding.id);
  const color = expected.field === 'color';
  assert.equal(color ? value.toLowerCase() : value, expected.value);
  // Recompile at the original declaration span, checking every reachable export.
  const audit = scoreTransfer(base, { name: binding.name, value }, proposal);
  assert.ok(audit.strict, 'invalid source patch or affected exports');
  assert.equal(after, color ? JSON.stringify(value) : String(value) + 'm');
  const text = source.slice(0, offset) + after + source.slice(offset + before.length);
  assert.equal(hash(text), audit.checks.overlaySha256);
  const next = graph(target, text);
  delta(base, next, binding, value);
  return withProject(target, source, async saved => withProject(target, text, async changed => {
    const fresh = sheets(next, changed, base.table);
    assert.notEqual(fresh.sheets.typed.sheetRevision, base.sheets.typed.sheetRevision);
    assert.notEqual(fresh.sheets.part.sheetRevision, base.sheets.part.sheetRevision);
    assert.deepEqual(fresh.fields, base.fields.map(f => f.id === id ? { ...f, value } : f));
    assert.throws(() => changed.proposeControl(target, request), { code: 'RG411' });
    const other = Object.keys(base.meshes).find(t => t !== target);
    const guard = saved.proposeControl(target, { ...request, preserveTargets: [other] });
    if (binding.also.includes(other)) assert.equal(guard.status, 'declined');
    else assert.deepEqual(guard, proposal);
    const { inspection, comparison, ...preview } = saved.previewControl(target, request, { ...views, compare: true });
    assert.deepEqual(preview, proposal);
    assert.ok(isDeepStrictEqual(comparison.saved, saved.inspect(target, views)), 'wrong saved preview');
    assert.ok(isDeepStrictEqual(inspection, changed.inspect(target, views)), 'wrong edited preview');
    const pixels = changedPixels(comparison.saved, inspection);
    assert.deepEqual(pixels, comparison.changedPixels);
    assert.ok(pixels.some(Boolean), 'no visible change in the four views');
    const glbs = await exportsFor(changed, next);
    for (const [exportName, glb] of Object.entries(glbs)) {
      assert.equal(glb.sha256 !== base.glbs[exportName].sha256, base.targets[id].includes(exportName));
    }
    return { id, name, value, affected: base.targets[id], source: hash(text), glbs,
      preview: { saved: hash(comparison.saved.png), edited: hash(inspection.png), pixels } };
  }));
}
