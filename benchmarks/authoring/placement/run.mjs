// node benchmarks/authoring/placement/run.mjs NEW_DIRECTORY
// Run each public input once, retain misses, and keep raw costing inputs out of the report.
import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { openProject } from 'riffglass';
import { png } from '../../../src/artifacts.mjs';
import { projectService } from '../../../src/mcp/project-service.mjs';
import { spliceSource } from '../../../src/mcp/source-edit.mjs';
import { pngPixels } from '../../../src/png-input.mjs';
import { hash } from '../../../src/project.mjs';
import { initializeProject } from '../../../src/templates.mjs';
import { verifyPlacementGlbs } from '../placement-glb.mjs';

const repo = resolve(import.meta.dirname, '../../..');
const key = readFileSync(new URL('cases.json', import.meta.url));
const cases = JSON.parse(key);
const views = ['front', 'quarter', 'right', 'back'];
const faces = ['left', 'right', 'below', 'above', 'back', 'front'];
const size = '192x192', filmSize = [256, 144];
const info = data => ({ bytes: Buffer.byteLength(data), sha256: hash(data) });
const json = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const sameKeys = (a, b) => equal(a.toSorted(), b.toSorted());

// Include empty directories, nested files and their exact contents. Never follow links.
function tree(root, prefix = '') {
  const entries = {};
  for (const name of readdirSync(root).sort()) {
    const path = join(root, name), stat = lstatSync(path);
    if (stat.isDirectory()) entries[name] = tree(path, prefix + name + '/');
    else {
      assert.ok(stat.isFile(), 'Unexpected entry ' + prefix + name);
      entries[name] = info(readFileSync(path));
    }
  }
  return entries;
}

// These generated fixtures spell their declarations part_<key>. Derive the
// unique call and token offsets directly from the original, without the host.
function literal(source, { child, support, side }, strings) {
  const declaration = 'part_' + child;
  const line = source.split('\n').find(s => s.startsWith('const ' + declaration + ' = '));
  const [find, oldAnchor, oldFace] = /\.place\((part_\w+), ("[a-z]+")\)/.exec(line);
  const start = source.indexOf(find);
  assert.equal(start, source.lastIndexOf(find), 'Expected a unique placement call');
  const anchor = 'part_' + support, face = JSON.stringify(side);
  const text = '.place(' + anchor + ', ' + face + ')';
  const edits = [[oldAnchor, anchor], [oldFace, face]].filter(([a, b]) => a !== b)
    .map(([before, after]) => ({ offset: start + find.indexOf(before), before, after }));
  const expectedSha256 = hash(source);
  const replace = { mode: 'replace', path: 'main.rg', expectedSha256, find, text };
  strings.replace = JSON.stringify({ find, text });
  strings.replaceWithRevision = JSON.stringify(replace);
  const draft = source.replace(find, text);
  assert.equal(spliceSource({ text: source, sha256: expectedSha256 }, replace), draft);
  return { draft, edits, declaration };
}

function differences(a, b) {
  assert.equal(a.length, b.length);
  let count = 0;
  for (let i = 0; i < a.length; i += 4) if (a.readUInt32LE(i) !== b.readUInt32LE(i)) count++;
  return count;
}

function sheetPicture({ png: bytes, report }, label, save, part) {
  const { width, height, tiles } = report;
  assert.equal(report.part, part);
  assert.equal(report.sha256, hash(bytes));
  assert.deepEqual(report.tile, { width: 192, height: 192 });
  assert.deepEqual(tiles.map(t => t.view), views);
  const image = pngPixels(bytes, width, height);
  const sheet = save(label + '.png', bytes);
  const pixels = [];
  const samples = tiles.map(({ x, y, view, flags, subject }) => {
    const stride = 192 * 4;
    const tile = Buffer.alloc(192 * stride);
    for (let i = 0; i < 192; i++) {
      const start = ((i + y) * width + x) * 4;
      assert.equal(image.copy(tile, i * stride, start, start + stride), stride);
    }
    pixels.push(tile);
    const picture = save(label + '-' + view + '.png', png({ width: 192, height: 192, pixels: tile }));
    return { ...picture, flags, coverage: subject?.coverage };
  });
  return { sheet, samples, pixels };
}

function checkPictures(result, preview, save, check) {
  const a = sheetPicture(preview.comparison.saved, 'before', save, result.request.child);
  const b = sheetPicture(preview.inspection, 'after', save, result.request.child);
  const changed = a.pixels.map((pixels, i) => differences(pixels, b.pixels[i]));
  result.pictures = { before: a.sheet, after: b.sheet, samples: views.map((view, i) =>
    ({ view, before: a.samples[i], after: b.samples[i], changedPixels: changed[i] })) };
  check(equal(changed, preview.comparison.changedPixels), 'SDK changed pixel counts disagree with the PNG tiles');
  check(changed.some(Boolean), 'No model picture changed');
}

function captureFilm(sdk, label, save) {
  const film = sdk.film('Film');
  const { frames, fps, seconds } = film;
  const samples = [0, Math.floor(frames / 4), Math.floor(frames / 2), frames - 1].map(frame => {
    const image = film.framePng(frame, ...filmSize);
    const picture = save(label + '-frame-' + frame + '.png', image);
    return { frame, picture, pixels: pngPixels(image, ...filmSize) };
  });
  return { timing: { frames, fps, seconds }, samples };
}

function checkFilm(result, a, b, check) {
  const samples = a.samples.map(({ frame, picture, pixels }, i) => {
    const next = b.samples[i];
    check(frame === next.frame, 'Different sampled film frame');
    return { frame, before: picture, after: next.picture, changedPixels: differences(pixels, next.pixels) };
  });
  result.film = { before: a.timing, after: b.timing, samples };
  check(equal(a.timing, b.timing), 'Film timing changed');
  check(samples.some(s => s.changedPixels), 'No sampled film frame changed');
}

// Compare complete touch sets. Even the largest fixture has only ten pairs.
function touches(report) {
  const { counts, shown, total, checked, separatedByBounds, unchecked } = report.contacts;
  const hits = shown.filter(h => h.kind === 'touch');
  assert.ok(!unchecked && checked + separatedByBounds === total && hits.length === (counts.touch ?? 0),
    'Incomplete contact evidence');
  assert.ok(hits.every(hit => hit.touchAxes?.length), 'Inconclusive touch');
  return hits.map(hit => hit.parts.toSorted().join(' ')).sort();
}

function checkMotion(result, preview, sheet, check) {
  const { request, expect } = result;
  const { child, support, side } = request;
  const { audit, comparison, inspection, followers, affectedTargets } = preview;
  const before = comparison.saved.report, after = inspection.report;
  const keys = [...sheet.parts.map(p => p.key), ...(sheet.passive ?? [])];
  result.keys = keys;
  check(sameKeys(before.parts, keys) && sameKeys(after.parts, keys), 'Unexpected part keys');
  check(sameKeys(affectedTargets, [result.target, 'Film']), 'Wrong dependent exports');
  check(audit.eligible && !audit.changed.length && !audit.unexpected.length && !audit.risk && !audit.reasons.length,
    'Unexpected motion, resizing or unsafe contact');
  check(sameKeys([child, ...followers], expect.moved), 'Wrong followers');
  check(sameKeys(audit.moved.map(p => p.key), expect.moved), 'Wrong moved keys');
  for (const { key, delta } of audit.moved) {
    check(audit.units === 'm' && delta.length === 3 && delta.every((d, i) => Math.abs(d - expect.deltaM[i]) <= 1e-9),
      'Wrong signed translation of ' + key);
  }
  const { contact, contacts } = audit;
  check(!contacts.unchecked && contacts.total === keys.length * (keys.length - 1) / 2 &&
    equal(contacts.counts, after.contacts.counts) && Object.keys(contacts.counts).every(k => ['gap', 'touch'].includes(k)),
    'Unsafe or incomplete draft contacts');
  const old = touches(before), next = touches(after);
  result.touches = { before: old, after: next };
  const required = [child, support].sort().join(' ');
  check(next.includes(required) && next.every(pair => old.includes(pair) || pair === required), 'Wrong contact set');
  const face = faces.indexOf(side);
  check(contact.kind === 'touch' && sameKeys(contact.parts, [child, support]) &&
    equal(contact.touchAxes, ['xyz'[face >> 1]]) && contact.distance <= contact.tolerance, 'Wrong support contact');
}

// Read opposing extents from the saved SDK triangle stream, including sign.
function checkFace(result, sdk, check) {
  const { child, support, side } = result.request;
  const face = faces.indexOf(side);
  const axis = face >> 1, positive = face % 2;
  const { positions, groups } = sdk.mesh(result.target);
  function extent(key, upper) {
    let value = upper ? -Infinity : Infinity;
    for (const group of groups) if (group.part === key) {
      for (const i of group.indices) {
        const p = positions[3 * i + axis];
        value = upper ? Math.max(value, p) : Math.min(value, p);
      }
    }
    return value;
  }
  const childM = extent(child, !positive), supportM = extent(support, positive);
  result.face = { axis: 'xyz'[axis], childM, supportM };
  check(Math.abs(childM - supportM) <= result.preview.audit.contact.tolerance, 'Wrong signed support extent');
}

function checkRefusal(result, preview, check) {
  const { expect } = result;
  const phase = preview.audit ? 'audit' : 'resolver';
  result.phase = phase;
  check(phase === expect.phase, 'Wrong refusal phase');
  check(phase === 'audit' ? !preview.audit.eligible && preview.audit.reasons.includes(expect.reason) :
    preview.reason === expect.reason, 'Wrong refusal reason');
  if (expect.riskKind) check(preview.audit?.risk?.kind === expect.riskKind, 'Wrong contact risk');
}

async function measure(result, strings, out) {
  const { id, target, request: intent, expect, errors } = result;
  const folder = join(out, 'private', id), root = join(folder, 'project');
  const media = join(out, 'media', id);
  mkdirSync(folder);
  initializeProject(root, 'asset');
  const entry = join(root, 'main.rg');
  const original = readFileSync(join(repo, result.source));
  const source = strings.source = original.toString('utf8');
  assert.ok(original.equals(Buffer.from(source)), 'Invalid UTF-8');
  writeFileSync(join(folder, 'before.rg'), original);
  writeFileSync(entry, original);
  const check = (ok, message) => { if (!ok) errors.push(message); };
  function capture(stage, action) {
    try { return action(); }
    catch (error) { errors.push(stage + ' failed. ' + message(error)); }
  }
  const initial = tree(root);
  result.trees = { before: hash(JSON.stringify(initial)) };
  function unchanged(stage, expected = initial) {
    const current = tree(root);
    result.trees[stage] = hash(JSON.stringify(current));
    check(equal(current, expected), stage + ' changed project files');
    return equal(current, expected);
  }
  function previewOnly(stage, action) {
    try { return capture(stage, action); }
    finally { unchanged(stage); }
  }
  const sdk = openProject(root), service = projectService(root);
  const sheet = sdk.placementSheet(target);
  const { sheetRevision, ...body } = sheet;
  const request = { ...structuredClone(intent), sheetRevision };
  strings.sheet = JSON.stringify(body);
  strings.sheetWithRevision = JSON.stringify(sheet);
  strings.request = JSON.stringify(intent);
  strings.requestWithRevision = JSON.stringify(request);
  result.literalRows = sdk.partSheet(target).rows.length;
  const options = { views, size, part: intent.child, contacts: true };
  const preview = previewOnly('sdk', () => sdk.previewPlacement(target, structuredClone(request), { ...options, compare: true }));
  const review = previewOnly('service', () => service.editPlacement({ target, request: structuredClone(request) }).details);
  if (review) {
    result.reply = info(JSON.stringify(review));
    writeFileSync(join(folder, 'review.json'), JSON.stringify(review));
  }
  const accepted = expect.status === 'accepted';
  const reference = accepted && capture('Literal replacement', () => literal(source, intent, strings));
  check(preview && review, 'Missing preview');
  if (!preview) return;
  const { inspection, comparison, ...metadata } = preview;
  result.preview = metadata;
  if (!review) return;
  result.status = preview.status === 'proposed' ? 'accepted' : preview.status === 'declined' ? 'refused' : 'unknown';
  check(result.status === expect.status, 'Unexpected placement outcome');
  check(preview.status === review.status, 'SDK and service disagree');
  for (const p of [preview, review]) if (p.status === 'declined') {
    check(!['apply', 'edits', 'inspection', 'comparison'].some(k => k in p), 'Refusal exposed an edit, save or picture');
  }
  if (result.status === 'refused') {
    check(equal(preview, review), 'Different refusal details');
    if (!accepted) checkRefusal(result, preview, check);
    return;
  }
  if (result.status !== 'accepted' || !accepted) return;
  const { apply, ...proposal } = review;
  const { fingerprint, previewFingerprint, ...move } = metadata;
  const { expectedSha256, revision, edits, declaration } = move;
  const reviewed = equal(move, proposal) && equal(apply, { target, placement: request,
    expectedSha256, revision, fingerprint, previewFingerprint });
  check(reviewed, 'Service save differs from SDK preview');
  check(expectedSha256 === hash(original) && move.path === 'main.rg' && declaration === reference?.declaration &&
    edits.length === expect.edits && equal(edits, reference?.edits), 'Wrong source edits');
  check(fingerprint === comparison?.saved.report.fingerprint && previewFingerprint === inspection?.report.fingerprint,
    'Wrong inspection fingerprints');
  mkdirSync(media);
  const save = (name, bytes) => {
    writeFileSync(join(media, name), bytes, { flag: 'wx' });
    return info(bytes);
  };
  capture('Motion', () => checkMotion(result, preview, sheet, check));
  capture('Pictures', () => checkPictures(result, preview, save, check));
  capture('Saved inspection', () => check(equal(comparison?.saved, sdk.inspect(target, options)), 'Saved inspection differs'));
  const film = capture('Original film', () => captureFilm(sdk, 'before', save));
  const before = capture('Original GLB', () => sdk.modelGlb(target, { editable: true }));
  if (before) result.beforeGlb = save('before.glb', before);
  if (!unchanged('beforeApply') || !reviewed || !move.audit?.eligible) return;
  result.save = service.editPlacement(structuredClone(apply), true).details;
  const saved = tree(root);
  result.trees.saved = hash(JSON.stringify(saved));
  const actual = readFileSync(entry);
  result.edited = info(actual);
  check(result.save.applied && result.save.fingerprint === previewFingerprint && result.save.sha256 === hash(actual),
    'Wrong save receipt');
  check(reference && actual.equals(Buffer.from(reference.draft)) && equal(saved, { ...initial, 'main.rg': info(actual) }),
    'Saved bytes differ from exact literal replacement');
  const next = openProject(root);
  capture('Reopened inspection', () => check(equal(inspection, next.inspect(target, options)), 'Draft inspection differs'));
  capture('Contact', () => checkFace(result, next, check));
  capture('Edited film', () => checkFilm(result, film, captureFilm(next, 'after', save), check));
  const after = capture('Edited GLB', () => next.modelGlb(target, { editable: true }));
  if (after) result.afterGlb = save('after.glb', after);
  check(before && after, 'Missing editable GLB');
  if (before && after) {
    try { result.glb = await verifyPlacementGlbs(before, after, expect.moved, expect.deltaM); }
    catch (error) { errors.push('GLB readback failed. ' + message(error)); }
  }
  unchanged('reopened', saved);
  try { projectService(root).editPlacement(structuredClone(apply), true); }
  catch (error) { result.replay = error.code ?? message(error); }
  check(result.replay === 'RG411', 'Original save was not rejected as stale');
  unchanged('replay', saved);
}

if (process.argv.length !== 3) throw Error('Pass one new output directory.');
const out = resolve(process.argv[2]);
const message = error => (error.code ? error.code + ' ' : '') + String(error.message).replaceAll(out, '<run>').replaceAll(repo, '<repo>');
mkdirSync(out, { mode: 0o700 });
mkdirSync(join(out, 'private'), { mode: 0o700 });
mkdirSync(join(out, 'media'));
const rows = [], raw = [];
for (const item of cases) {
  const row = { ...item, status: 'error', errors: [] };
  const strings = { id: item.id };
  try { await measure(row, strings, out); }
  catch (error) { row.errors.push(message(error)); }
  if (row.expect.status === 'accepted' && !(row.save?.applied && row.pictures && row.film && row.glb &&
      row.replay === 'RG411')) row.errors.push('Incomplete positive evidence');
  row.inputs = Object.fromEntries(Object.entries(strings).filter(([k]) => k !== 'id').map(([k, v]) => [k, info(v)]));
  row.passed = !row.errors.length;
  rows.push(row);
  raw.push(strings);
}
const count = test => rows.filter(test).length;
const summary = {
  total: rows.length, passed: count(r => r.passed), missed: count(r => !r.passed),
  accepted: count(r => r.status === 'accepted'), refused: count(r => r.status === 'refused'),
  acceptedPasses: count(r => r.passed && r.status === 'accepted'),
  refusedPasses: count(r => r.passed && r.status === 'refused'),
  saves: count(r => r.save?.applied), stale: count(r => r.replay === 'RG411'),
  faces: faces.filter(face => rows.some(r => r.passed && r.status === 'accepted' && r.request.side === face)),
  branches: count(r => r.passed && r.preview?.followers?.length),
  glbWarnings: rows.reduce((n, r) => n + (r.glb?.warnings ?? 0), 0),
};
json(join(out, 'private', 'strings.json'), raw);
json(join(out, 'report.json'), { key: info(key), views, size, filmSize, summary, cases: rows });
console.log(JSON.stringify(summary));
if (summary.missed) process.exitCode = 1;
