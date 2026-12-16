import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { loadProject } from '../src/project.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { initializeProject } from '../src/templates.mjs';
import { applyPlacementPatch, proposePlacement } from '../src/part-placement.mjs';

const train = readFileSync(new URL('../docs/release/agent-proof/spatial/assets/recheck-t4a.rg', import.meta.url), 'utf8');
const target = 'Model';
const options = { views: ['right', 'front', 'back'], size: '128x112' };

function setup(t, source = train) {
  const root = mkdtempSync(join(tmpdir(), 'rg-placement-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  initializeProject(root, 'asset');
  const save = (text, file = 'main.rg') => writeFileSync(join(root, file), text);
  const read = (file = 'main.rg') => readFileSync(join(root, file), 'utf8');
  save(source);
  const sdk = openProject(root);
  const { sheetRevision } = sdk.placementSheet(target);
  const request = { sheetRevision, child: 'wagon', support: 'engine', side: 'right' };
  return { root, sdk, request, save, read };
}

test('a branch move compares the right pictures, reports every follower and never saves', t => {
  const { root, sdk, request, save, read } = setup(t);
  const files = readdirSync(root);
  assert.deepEqual(sdk.partSheet(target).rows, []);
  const preview = sdk.previewPlacement(target, request, { ...options, compare: true });
  assert.equal(preview.status, 'proposed');
  assert.deepEqual(preview.followers, ['lamp']);
  const { audit, inspection, comparison } = preview;
  assert.deepEqual(audit.moved.map(p => p.key), ['wagon', 'lamp']);
  assert.ok(audit.eligible && !audit.contacts.unchecked);
  assert.deepEqual(audit.contact.touchAxes, ['x']);
  for (const { delta } of audit.moved) {
    assert.ok(Math.abs(delta[0] - 0.8) < 1e-9 && !delta[1] && Math.abs(delta[2] - 8/15) < 1e-9);
  }
  assert.ok(comparison.changedPixels.some(Boolean));
  assert.deepEqual(comparison.saved, sdk.inspect(target, { ...options, part: 'wagon' }));
  assert.equal(preview.fingerprint, comparison.saved.report.fingerprint);
  assert.equal(preview.previewFingerprint, inspection.report.fingerprint);
  const follower = sdk.previewPlacement(target, request, { ...options, part: 'lamp' });
  assert.equal(follower.comparison, undefined);
  assert.equal(follower.inspection.report.part, 'lamp');
  assert.equal(follower.revision, preview.revision);
  assert.deepEqual(readdirSync(root), files);
  assert.equal(read(), train);
  save(train.replace('"back"', '"right"'));
  const changed = openProject(root);
  assert.deepEqual(inspection, changed.inspect(target, { ...options, part: 'wagon' }));
  assert.throws(() => changed.previewPlacement(target, request), { code: 'RG411' });
  assert.throws(() => sdk.previewPlacement(target, request), { code: 'RG411' });
});

test('refuse rescaling, collisions, cycles and protected exports without exposing a patch or pictures', t => {
  const { sdk, request, read } = setup(t);
  for (const change of [{ side: 'above' }, { support: 'lamp' }, { preserveTargets: ['Film'] }, { side: 'back' }]) {
    const preview = sdk.previewPlacement(target, { ...request, ...change }, { compare: true });
    assert.equal(preview.status, 'declined');
    for (const field of ['edits', 'inspection', 'comparison', 'revision', 'apply']) assert.ok(!(field in preview));
    if (change.side === 'above') {
      assert.deepEqual(preview.audit.changed, ['engine', 'wagon', 'stack', 'lamp']);
      assert.equal(preview.audit.eligible, false);
    } else assert.equal(preview.audit, undefined);
  }
  assert.equal(read(), train);
  assert.throws(() => sdk.previewPlacement(target, request, { frames: [0] }), { code: 'RG405' });
  assert.throws(() => sdk.previewPlacement(target, request, { compare: 'no' }), { code: 'RG405' });
  assert.throws(() => sdk.previewPlacement(target, { ...request, edits: [] }), { code: 'RG429' });
});

test('a placement preview notices changes beyond the edited path and even in the middle of inspection', t => {
  const { sdk, save, read, request } = setup(t);
  const lock = read('riffglass.lock.json');
  save(lock + ' ', 'riffglass.lock.json');
  assert.throws(() => sdk.previewPlacement(target, request), { code: 'RG411' });
  save(lock, 'riffglass.lock.json');
  const views = ['front', 'back'];
  const original = views.map;
  views.map = function (...args) {
    save(train + '// concurrent change');
    return original.apply(this, args);
  };
  assert.throws(() => sdk.previewPlacement(target, request, { views, compare: true }), { code: 'RG411' });
  assert.equal(read(), train + '// concurrent change');
});

// Digests are not capabilities. Even a client that can calculate every
// valid hash cannot make the placement writer accept a failed geometry audit.
test('the placement writer rechecks the whole mesh before saving a reconstructed apply object', t => {
  const { root, request, read } = setup(t);
  const sources = new Map();
  const project = loadProject(root, sources);
  const placement = { ...request, side: 'above' };
  const proposal = proposePlacement(project, sources, target, placement);
  assert.equal(proposal.status, 'proposed');
  const { expectedSha256, revision } = proposal;
  const overlay = new Map([['main.rg', applyPlacementPatch(train, proposal)]]);
  const next = loadProject(root, new Map(), { overlay });
  const fingerprint = project.plan(project.target(target)).fingerprint;
  const previewFingerprint = next.plan(next.target(target)).fingerprint;
  const input = { target, placement, expectedSha256, revision, fingerprint, previewFingerprint };
  assert.throws(() => projectService(root).editPlacement(input, true), { code: 'RG429' });
  assert.equal(read(), train);
});

test('a sphere touching the inside of a wall cannot pass as a retained external touch', t => {
  const { sdk, request } = setup(t, `const Old = box(1m, 1m, 1m).at(-1.5m, 3.5m, 0m).namedPart("old")
const Base = box(1m, 1m, 1m).at(0.5m, 0m, 0m).namedPart("base")
const Wall = box(2m, 10m, 4m).at(2m, 0m, 0m).namedPart("wall")
const Lamp = sphere(1m, 8).place(Old, "right").namedPart("lamp")
const Model = merge([Old, Base, Wall, Lamp])
export Model to "model.glb"
`);
  const move = sdk.previewPlacement(target, { ...request, child: 'lamp', support: 'base' }, { size: '96x96' });
  assert.equal(move.status, 'declined');
  assert.deepEqual(move.audit.risk.parts.toSorted(), ['lamp', 'wall']);
  assert.equal(move.audit.risk.kind, 'unverified-touch');
});

test('contact tolerance cannot hide an entire thin cone inside a wall', t => {
  const { sdk, request } = setup(t, `const Old = box(1m,1m,1m).at(-150m,1.50001m,0m).namedPart("old")
const Base = box(1m,1m,1m).at(150m,1.5m,0m).namedPart("base")
const Wall = box(600m,1m,300m).at(0m,0.5m,0m).namedPart("wall")
const Lamp = cone(100m,0.00001m,8).place(Old,"below").namedPart("lamp")
const Model = merge([Old, Base, Wall, Lamp])
export Model to "model.glb"
`);
  const move = sdk.previewPlacement(target, { ...request, child: 'lamp', support: 'base', side: 'below' }, { size: '96x96' });
  assert.equal(move.status, 'declined');
  assert.deepEqual(move.audit.risk.parts.toSorted(), ['lamp', 'wall']);
  assert.equal(move.audit.risk.kind, 'unverified-touch');
});

test('an import swapped for an identical source alias cannot bypass preservation', t => {
  const { root, save, read } = setup(t);
  const parts = `const A = box(1m,1m,1m).namedPart("base")
const B = box(1m,1m,1m).place(A, "left").namedPart("lamp")
pub const Model = merge([A,B])
`;
  save(parts, 'parts.rg');
  save(parts, 'alias.rg');
  save(`use "alias.rg"
pub const Keep = Model
`, 'other.rg');
  save(`use "parts.rg"
use "other.rg"
export Model to "model.glb"
export Keep to "keep.glb"
`);
  const sdk = openProject(root);
  const { sheetRevision } = sdk.placementSheet(target);
  const request = { child: 'lamp', support: 'base', side: 'right', sheetRevision, preserveTargets: ['Keep'] };
  const service = projectService(root);
  const { details } = service.editPlacement({ target, request });
  assert.deepEqual(details.affectedTargets, ['Model']);
  rmSync(join(root, 'alias.rg'));
  try { symlinkSync('parts.rg', join(root, 'alias.rg')); }
  catch (error) {
    if (error.code === 'EPERM') return t.skip('This account cannot create symbolic links.');
    throw error;
  }
  const alias = { code: 'RG401' };
  assert.throws(() => sdk.previewPlacement(target, request), alias);
  assert.throws(() => service.editPlacement({ target, request }), alias);
  assert.throws(() => service.editPlacement(details.apply, true), alias);
  assert.equal(read('parts.rg'), parts);
  assert.equal(read('alias.rg'), parts);
});

test('a placement proposal cannot replace malformed bytes through a UTF-8 string', t => {
  const { root, save, request } = setup(t);
  const original = Buffer.concat([Buffer.from([47, 47, 32, 254, 10]), Buffer.from(train)]);
  save(original);
  const sdk = openProject(root);
  const { sheetRevision } = sdk.placementSheet(target);
  assert.throws(() => sdk.previewPlacement(target, { ...request, sheetRevision }), { code: 'RG411' });
  assert.deepEqual(readFileSync(join(root, 'main.rg')), original);
});

test('a reconstructed placement save cannot bypass the MCP preview byte limit', t => {
  const consumers = Array.from({ length: 70 }, (_, i) => {
    const name = 'View' + 'X'.repeat(102) + i;
    return 'const ' + name + ' = Model\nexport ' + name + ' to "view' + i + '.glb"\n';
  });
  const text = train + '\n' + consumers.join('');
  const { root, sdk, request, read } = setup(t, text);
  const move = sdk.previewPlacement(target, request, { views: ['right'], size: '96x96' });
  assert.equal(move.status, 'proposed');
  assert.equal(move.affectedTargets.length, 72);
  const service = projectService(root);
  const budget = { code: 'RG429', message: /8 KiB/ };
  assert.throws(() => service.editPlacement({ target, request }), budget);
  const { expectedSha256, revision, fingerprint, previewFingerprint } = move;
  const save = { target, placement: request, expectedSha256, revision, fingerprint, previewFingerprint };
  assert.throws(() => service.editPlacement(save, true), budget);
  assert.equal(read(), text);
});

test('an English preview lowers to the same guarded move and refuses stale or malformed directions', t => {
  const { sdk, request, read } = setup(t);
  const { sheetRevision } = request;
  const intent = { sheetRevision, move: 'Put the wagon to the right of the engine.' };
  const opts = { size: '96x96', views: ['front', 'quarter'], compare: true };
  const selected = sdk.previewPlacement(target, intent, opts);
  assert.equal(selected.status, 'proposed');
  assert.deepEqual(selected, sdk.previewPlacement(target, request, opts));
  const decline = sdk.previewPlacement(target, { ...intent, preserveTargets: ['Film'] });
  assert.equal(decline.status, 'declined');
  assert.match(decline.reason, /preservation/);
  const geometry = sdk.previewPlacement(target, { sheetRevision, move: 'Move wagon above engine' });
  assert.equal(geometry.status, 'declined');
  assert.equal(geometry.audit.eligible, false);
  assert.ok(!('edits' in geometry));
  const stale = { ...intent, sheetRevision: 'f'.repeat(64) };
  assert.throws(() => sdk.previewPlacement(target, stale), { code: 'RG411' });
  let reads = 0;
  const get = () => { reads++; };
  for (const input of [{ ...request, ...intent }, { ...intent, support: undefined }, { ...intent, edits: [] },
    { ...intent, move: ' ' }, { ...intent, move: null }, { ...intent, move: 'a'.repeat(513) },
    { ...intent, preserveTargets: ['Film', 'Film'] }, Object.defineProperty({ ...intent }, 'move', { get }),
    new Proxy(intent, { get })]) {
    assert.throws(() => sdk.previewPlacement(target, input), { code: 'RG429' });
  }
  assert.equal(reads, 0);
  assert.equal(read(), train);
});

test('keepPartSizes pins the original scale and rechecks unchanged and adjusted fits', t => {
  const { sdk, request, save, read } = setup(t);
  const { sheetRevision } = request;
  const fixed = { sheetRevision, keepPartSizes: true, move: 'Put the lamp below the engine' };
  const preview = sdk.previewPlacement(target, fixed, { ...options, compare: true });
  assert.equal(preview.status, 'proposed');
  assert.equal(preview.keepPartSizes, true);
  assert.equal(preview.fit.axis, 'height');
  assert.ok(Math.abs(preview.fit.after - 16 / 15) < 1e-12);
  assert.deepEqual(preview.audit.changed, []);
  assert.deepEqual(preview.audit.unexpected, []);
  assert.ok(preview.comparison.changedPixels.some(Boolean));
  assert.deepEqual(preview.audit.moved.map(r => r.key), ['lamp']);
  const normal = sdk.previewPlacement(target, request, options);
  const unchanged = sdk.previewPlacement(target, { ...request, keepPartSizes: true }, options);
  assert.equal(unchanged.fit, undefined);
  assert.notEqual(unchanged.revision, normal.revision);
  assert.deepEqual(unchanged.inspection, normal.inspection);
  for (const input of [{ ...fixed, fit: preview.fit }, { ...fixed, keepPartSizes: false }]) {
    assert.throws(() => sdk.previewPlacement(target, input), { code: 'RG429' });
  }
  assert.equal(read(), train);
  save(train.replace('.fitSize(0.8m)', '.fitSize(0.7m)'));
  assert.throws(() => sdk.previewPlacement(target, fixed), { code: 'RG411' });
});

test('the nearest short decimal must not move a refitted model outside its legal scale', t => {
  for (const [size, height, fit, limit] of [[2, 0.008, 0.002, 0.001], [0.4, 0.173, 400, 1000]]) {
    const source = [
      `const A = box(${size}m, ${size}m, ${size}m).namedPart("base")`,
      `const B = box(${size / 2}m, ${height}m, ${size / 2}m).place(A, "right").namedPart("cap")`,
      `const Model = merge([A, B]).fitSize(${fit}m)`,
      'export Model to "model.glb"',
    ].join('\n');
    const { sdk, root, request: { sheetRevision }, read } = setup(t, source);
    const request = { sheetRevision, child: 'cap', support: 'base', side: 'above', keepPartSizes: true };
    const preview = sdk.previewPlacement(target, request, options);
    assert.equal(preview.status, 'proposed');
    const expected = limit * (size + height);
    assert.ok(Math.abs(preview.fit.after / expected - 1) < 1e-14);
    assert.deepEqual(preview.audit.changed, []);
    const service = projectService(root);
    const { details } = service.editPlacement({ target, request });
    assert.deepEqual(details.edits, preview.edits);
    assert.ok(service.editPlacement(details.apply, true).details.applied);
    assert.ok(read().includes('.fitSize(' + preview.fit.after + 'm)'));
    assert.deepEqual(openProject(root).inspect(target, { ...options, part: 'cap' }), preview.inspection);
  }
});
