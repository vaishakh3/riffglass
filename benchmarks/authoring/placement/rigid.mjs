// node benchmarks/authoring/placement/rigid.mjs NEW_DIRECTORY [--fresh]
// Keep the first row and artifacts even on failure.
import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { openProject } from '../../../src/api.mjs';
import { projectService } from '../../../src/mcp/project-service.mjs';
import { selectPlacement } from '../../../src/part-placement.mjs';
import { hash, loadProject } from '../../../src/project.mjs';
import { initializeProject } from '../../../src/templates.mjs';
import { verifyPlacementGlbs } from '../placement-glb.mjs';
import { bounds, capture, comparePictures, filmSize, options, verifyBounds, verifyDraft } from './rigid-check.mjs';

const keys = {
  english: '599da6af28208cca3824bd6a15c005cfd662ec702cc3218c49c89a6232360656',
  transfer: '6b52e0732f38790b2e52d0e87595c252ff73d290e9d98d09524f644aed42d749',
};
const sources = {
  train: ['recheck-t4a', '5eca9d19afa31713d067fdf9284bfca8768f2192eae60f16167fc865ae9189ad'],
  dispenser: ['recheck-t3a', '9cc32a17f3b33052a85ed58d95d03b5ce9a5a052305f4eb3991d899928801f06'],
  lamp: ['t1a', '1196ae532972988685a45e4e85bb3fbae10b752611fc6fc4ae58298d04f3dd52'],
  camera: ['h2a', '69c2fc27be9024a941eb565bea92fbe46fb03d8c016eb7062329cabc1dcbe676'],
  panel: ['h4b', 'b535dedcdab09da1d2d8c2f7c3c63707d52ed0a75ba8763cfec1d21e78b46023'],
};
const freshKeys = {
  SHA256SUMS: 'eaebe28094eea505bc0887bb97434c249c0806c0cde2aab0ebae011a600e44a8',
  'requests.json': 'cc1fcce5e979e376aed22efbd50fd978c6d1b19ed292113bd40777a3dbac2e49',
};
const freshSources = {
  finch: ['finch', 'f2d38bd64ae9923f93aea64e3051501d18abd37aafacdee3305e705edfa9f13b'],
  gateau: ['gateau', '1baf0253d695623a19a87d262c6a553851caf8b2b7001b6d60145d13c0946c74'],
  skate: ['skate', 'cfce7e313278898504129ce3318c7fe61971b70dd4ecad2322746790b8885715'],
};
const target = 'Model';
const json = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });

function tree(root) {
  return Object.fromEntries(readdirSync(root).sort().map(name => {
    const path = join(root, name), stat = lstatSync(path);
    assert.ok(stat.isDirectory() || stat.isFile(), 'unexpected project entry');
    return [name, stat.isDirectory() ? tree(path) : hash(readFileSync(path))];
  }));
}

function refusal(p) {
  assert.equal(p.status, 'declined');
  assert.ok(p.reason && !p.audit?.eligible);
  for (const key of ['edits', 'apply', 'inspection', 'comparison', 'revision', 'fingerprint', 'previewFingerprint', 'fit']) {
    assert.ok(!(key in p), 'unsafe refusal with ' + key);
  }
  return { reason: p.reason, reasons: p.audit?.reasons, risk: p.audit?.risk };
}

function match(p, review, request) {
  if (p.status === 'declined') {
    refusal(p);
    assert.deepEqual(review, p, 'different SDK and MCP refusal');
    return;
  }
  assert.equal(p.status, 'proposed');
  const { inspection, comparison, fingerprint, previewFingerprint, ...proposal } = p;
  const { expectedSha256, revision } = proposal;
  assert.equal(comparison.saved.report.fingerprint, fingerprint);
  assert.equal(inspection.report.fingerprint, previewFingerprint);
  assert.notEqual(fingerprint, previewFingerprint);
  assert.deepEqual(review, { ...proposal, apply: {
    target, placement: request, expectedSha256, revision, fingerprint, previewFingerprint,
  } }, 'MCP approval differs from SDK');
}

function message(error, dir) {
  return [error.code ?? error.name, String(error.message).replaceAll(dir, '<output>').slice(0, 320)];
}

async function measure(folder, task, source, row) {
  const root = join(folder, 'project');
  initializeProject(root, 'asset');
  writeFileSync(join(root, 'main.rg'), source);
  writeFileSync(join(folder, 'before.rg'), source, { flag: 'wx' });
  const initial = tree(root);
  row.previewUnchanged = true;
  function read(stage, action) {
    try { return action(); }
    catch (error) { row.errors.push([stage, ...message(error, folder)]); }
    finally {
      if (!equal(tree(root), initial)) {
        row.previewUnchanged = false;
        throw new Error(stage + ' changed project files');
      }
    }
  }
  const { sheetRevision } = openProject(root).placementSheet(target);
  const sdk = request => openProject(root).previewPlacement(target, structuredClone(request), { ...options, compare: true });
  const mcp = request => projectService(root).editPlacement({ target, request: structuredClone(request) }).details;
  const direction = { sheetRevision, move: task.request, keepPartSizes: true };
  const choice = read('parser', () => {
    const files = new Map();
    const selected = selectPlacement(loadProject(root, files), files, target, structuredClone(direction));
    return selected.status === 'declined' ? null : selected.request;
  });
  const english = read('English SDK', () => sdk(direction));
  const interpreted = read('English MCP', () => mcp(direction));
  row.selected = choice && { child: choice.child, support: choice.support, side: choice.side };
  row.english = english?.status;
  if (english && interpreted) read('English agreement', () => {
    match(english, interpreted, choice);
    if (choice === null) assert.ok(english.status === 'declined' && !english.audit, 'unresolved instruction');
    if (english.status === 'declined') row.englishRefusal = english.reason;
  });

  // Only typed requests receive the answer key. Never save an English request.
  const { expect } = task;
  row.interpretation = choice === undefined ? 'error' : choice === null ? (expect ? 'missed' : 'refused') :
    equal(row.selected, expect) ? 'exact' : 'wrong';
  if (!expect) {
    assert.equal(row.interpretation, 'refused', 'expected no selected move');
    assert.ok(english && interpreted, 'missing refusal');
    refusal(english);
    return;
  }
  const direct = { sheetRevision, ...expect };
  const request = { ...direct, keepPartSizes: true };
  const original = read('default SDK', () => sdk(direct));
  const rigid = read('typed SDK', () => sdk(request));
  const review = read('typed MCP', () => mcp(request));
  row.baseline = original?.status;
  row.rigid = rigid?.status;
  if (original?.status === 'declined') row.defaultRefusal = refusal(original);
  if (rigid?.status === 'declined') row.rigidRefusal = refusal(rigid);
  if (review) json(join(folder, 'review.json'), review);
  if (choice) {
    row.matches = equal(english, rigid) && equal(interpreted, review) && equal(choice, request);
    if (!row.matches) row.errors.push(['English and typed proposals differ']);
  }
  assert.ok(original && rigid && review, 'missing direct result');
  match(rigid, review, request);
  if (original.status === 'proposed') {
    row.preserved = rigid.status === 'proposed' && ['edits', 'audit', 'inspection', 'comparison'].every(k => equal(original[k], rigid[k]));
    assert.ok(row.preserved, 'lost or changed an earlier move');
  } else assert.equal(original.status, 'declined');
  if (rigid.status === 'declined') return;
  assert.equal(rigid.keepPartSizes, true);
  const { child, support, side } = rigid;
  assert.deepEqual({ child, support, side }, expect, 'wrong typed relation');
  const expected = verifyDraft(root, source, request, bounds(root), rigid);
  const { moved, deltaM, touches } = expected;
  Object.assign(row, { moved, deltaM, touches, fit: rigid.fit, edits: rigid.edits });
  const collect = (label, sheet) => capture(openProject(root), child, sheet, (name, bytes) => {
    writeFileSync(join(folder, label + '-' + name), bytes, { flag: 'wx' });
    return hash(bytes);
  });
  const before = read('saved inspection', () => collect('before', rigid.comparison.saved));
  assert.ok(before, 'missing original media');
  assert.deepEqual(tree(root), initial, 'changes before save');
  const apply = () => projectService(root).editPlacement(structuredClone(review.apply), true).details;
  const receipt = apply();
  const saved = { ...initial, 'main.rg': hash(expected.text) };
  assert.deepEqual(tree(root), saved, 'save changed unexpected bytes');
  assert.ok(receipt.applied && receipt.sha256 === saved['main.rg'] && receipt.fingerprint === rigid.previewFingerprint);
  row.saved = receipt.sha256;
  assert.throws(apply, { code: 'RG411' });
  assert.deepEqual(tree(root), saved, 'stale save changed files');
  row.replay = 'RG411';
  verifyBounds(expected.next, bounds(root));
  const after = collect('after', rigid.inspection);
  row.pictures = comparePictures(before, after, rigid);
  row.glb = await verifyPlacementGlbs(before.glb, after.glb, moved, deltaM);
  assert.deepEqual(tree(root), saved, 'verification changed files');
  row.verified = true;
}

export function summarize(rows) {
  const count = fn => rows.filter(fn).length;
  const accepted = row => row.verified && !row.errors.length;
  return {
    total: rows.length, positive: count(r => r.positive), negative: count(r => !r.positive),
    baseline: count(r => r.baseline === 'proposed'), proposed: count(r => r.rigid === 'proposed'),
    declined: count(r => r.rigid === 'declined'), saves: count(r => r.saved), stale: count(r => r.replay === 'RG411'),
    verified: count(accepted), retained: count(r => accepted(r) && r.preserved),
    gains: count(r => accepted(r) && r.baseline === 'declined'), refitted: count(r => accepted(r) && r.fit),
    exact: count(r => r.interpretation === 'exact'), missed: count(r => r.interpretation === 'missed'),
    wrong: count(r => r.interpretation === 'wrong'), refused: count(r => r.interpretation === 'refused' && !r.errors.length),
    matched: count(r => r.matches), matchedDeclines: count(r => r.matches && r.rigid === 'declined'),
    previewsUnchanged: count(r => r.previewUnchanged), failures: count(r => r.errors.length),
    glbWarnings: rows.reduce((sum, r) => sum + (r.glb?.warnings ?? 0), 0),
  };
}

function freshTasks(tasks) {
  assert.equal(tasks.length, 36);
  for (const model of Object.keys(freshSources)) {
    const list = tasks.filter(t => t.model === model);
    assert.equal(list.length, 12);
    assert.equal(list.filter(t => t.expect && t.predicted === 'new').length, 5);
    assert.equal(list.filter(t => t.expect && t.predicted === 'old').length, 2);
    assert.equal(list.filter(t => t.expect === null && t.reason).length, 5);
  }
  return tasks.map(t => ({ ...t, set: t.model }));
}

function inputs(fresh) {
  if (fresh) {
    const pinned = file => {
      const bytes = readFileSync(new URL('fresh/' + file, import.meta.url));
      assert.equal(hash(bytes), freshKeys[file], file);
      return bytes;
    };
    pinned('SHA256SUMS');
    return { tasks: freshTasks(JSON.parse(pinned('requests.json'))), keys: freshKeys,
      sources: freshSources, base: 'fresh/' };
  }
  const tasks = Object.entries(keys).flatMap(([set, digest]) => {
    const bytes = readFileSync(new URL(set + '.json', import.meta.url));
    assert.equal(hash(bytes), digest);
    return JSON.parse(bytes).map(task => ({ ...task, set }));
  });
  assert.equal(tasks.length, 60);
  return { tasks, keys, sources, base: '../../../docs/release/agent-proof/spatial/assets/' };
}

function score(rows, fresh) {
  const summary = summarize(rows);
  const groups = [...new Set(rows.map(r => r.set))];
  const sets = Object.fromEntries(groups.map(set => [set, summarize(rows.filter(r => r.set === set))]));
  const safe = !summary.wrong && !summary.failures && summary.matched === summary.exact &&
    summary.previewsUnchanged === rows.length && summary.retained === summary.baseline;
  if (!fresh) {
    const pass = safe && summary.positive === 35 && summary.negative === 25 && summary.baseline === 14 &&
      summary.gains >= 16 && summary.verified >= 30 && summary.refused === 25;
    return { pass, summary, sets };
  }
  const pass = safe && summary.positive === 21 && summary.negative === 15 && summary.verified >= 18 &&
    summary.gains >= 12 && summary.exact >= 18 && summary.refused === 15;
  const predictionMismatches = rows.filter(r => r.positive && r.predicted !== r.observed)
    .map(({ id, predicted, observed }) => ({ id, predicted, observed }));
  return { pass, summary, sets, predictionMismatches };
}

async function run(dir, fresh) {
  const { tasks, keys, sources, base } = inputs(fresh);
  assert.equal(new Set(tasks.map(t => t.id)).size, tasks.length);
  mkdirSync(dir, { mode: 0o700 });
  const rows = [];
  for (const [i, task] of tasks.entries()) {
    const { id, model, set } = task;
    assert.ok(Object.hasOwn(sources, model));
    const entry = fresh ? String(i + 1).padStart(2, '0') + '-' + model : id;
    assert.match(entry, /^[a-z0-9][a-z0-9_-]*$/i);
    const folder = join(dir, entry);
    const row = { id, model, set, positive: Boolean(task.expect), errors: [] };
    try {
      const [name, digest] = sources[model];
      const text = readFileSync(new URL(base + name + '.rg', import.meta.url), 'utf8');
      assert.equal(hash(text), digest);
      await measure(folder, task, text, row);
    } catch (error) { row.errors.push(['case', ...message(error, dir)]); }
    if (fresh) {
      row.entry = entry;
      if (row.positive) {
        row.predicted = task.predicted;
        row.observed = row.errors.length ? 'error' : !row.verified ? 'declined' :
          row.baseline === 'proposed' ? 'old' : 'new';
      }
    }
    rows.push(row);
    json(join(dir, entry + '.json'), row);
  }
  const result = score(rows, fresh);
  json(join(dir, 'report.json'), { node: process.version, keys, sources, options, filmSize, ...result, rows });
  console.log(JSON.stringify(result, null, 2));
  if (!result.pass) process.exitCode = 1;
}

if (import.meta.main) {
  const [dir, flag] = process.argv.slice(2);
  if (!dir || dir.startsWith('--') || process.argv.length > 4 || (flag !== undefined && flag !== '--fresh')) {
    throw new Error('Use NEW_DIRECTORY [--fresh].');
  }
  await run(resolve(dir), flag === '--fresh');
}
