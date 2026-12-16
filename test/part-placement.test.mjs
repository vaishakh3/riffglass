import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compile } from '../src/compiler.mjs';
import { applyPlacementPatch, placementRevision, placementSheet, proposePlacement } from '../src/part-placement.mjs';
import { controlSheet, partSheet } from '../src/project-controls.mjs';
import { hash, loadProject } from '../src/project.mjs';
import { templateDirectory } from '../src/templates.mjs';

const fixture = path => readFileSync(new URL('../docs/' + path + '.rg', import.meta.url), 'utf8');
const train = fixture('release/agent-proof/spatial/assets/recheck-t4a');
const model = (parts, list = 'A, B') => parts + '\nconst Model = merge([' + list + '])\nexport Model to "model.glb"\n';
const base = 'const A = box(1m, 1m, 1m).namedPart("base")\n';
const lamp = 'const B = sphere(1m).place(A, "front").namedPart("lamp")\n';
const bench = model(base + lamp);

function setup(text, modules = {}) {
  const sources = new Map();
  const overlay = new Map([['main.rg', text], ...Object.entries(modules)]);
  const project = loadProject(templateDirectory('asset'), sources, { overlay });
  const sheet = placementSheet(project, sources, 'Model');
  const request = (child = 'lamp', support = 'base', side = 'back', preserveTargets) =>
    ({ sheetRevision: sheet.sheetRevision, child, support, side, ...(preserveTargets && { preserveTargets }) });
  const propose = (...args) => proposePlacement(project, sources, 'Model', request(...args));
  const draft = proposal => applyPlacementPatch(sources.get(proposal.path), proposal);
  return { project, sources, sheet, request, propose, draft };
}

test('train uses two exact tokens, preserves the film source and leaves a live relationship', () => {
  const { project, sources, sheet, propose, draft } = setup(train);
  assert.deepEqual(sheet.parts, [
    { key: 'engine' }, { key: 'wagon', support: 'engine', side: 'back' },
    { key: 'stack', support: 'engine', side: 'above' }, { key: 'lamp', support: 'wagon', side: 'back' },
  ]);
  const bytes = Buffer.byteLength(JSON.stringify(sheet));
  assert.equal(placementSheet(project, sources, 'Model', bytes - 1), null);
  assert.deepEqual(placementSheet(project, sources, 'Model', bytes), sheet);
  sheet.parts.at(-1).support = 'engine';
  const change = propose('lamp', 'engine', 'front');
  assert.equal(change.status, 'proposed');
  assert.equal(change.sheetRevision, sheet.sheetRevision);
  assert.deepEqual(change.previous, { support: 'wagon', side: 'back' });
  assert.deepEqual(change.affectedTargets, ['Model', 'Film']);
  assert.deepEqual(change.followers, []);
  assert.equal(change.expectedSha256, hash(train));
  assert.equal(change.declaration, 'part_lamp');
  assert.equal(change.path, 'main.rg');
  assert.deepEqual(change.edits.map(({ before, after }) => [before, after]), [['part_wagon', 'part_engine'], ['"back"', '"front"']]);
  const next = draft(change);
  assert.equal(next, train.replace('place(part_wagon, "back")', 'place(part_engine, "front")'));
  const measure = text => {
    const { project } = setup(text);
    const parts = project.plan(project.target('Model')).value;
    return new Map(parts.map(p => [p.key, p.center]));
  };
  const before = measure(train), after = measure(next);
  for (const key of ['engine', 'stack', 'wagon']) assert.deepEqual(after.get(key), before.get(key));
  assert.ok(Math.abs(after.get('lamp')[2] - before.get('lamp')[2] - 4 / 3) < 1e-12);
  const wider = measure(next.replace('6m, 4m, 4m', '6m, 4m, 6m'));
  assert.ok(wider.get('lamp')[2] > after.get('lamp')[2]);
  assert.equal(sources.get('main.rg'), train);
  assert.equal(propose('lamp', 'engine', 'front', ['Film']).status, 'declined');
  assert.equal(propose('lamp', 'engine', 'front', ['Missing']).status, 'declined');
});

test('one-token support and side edits track followers in any merge order, refusing cycles', () => {
  const { propose, draft } = setup(train);
  const change = propose('wagon', 'engine', 'right');
  assert.deepEqual(change.followers, ['lamp']);
  assert.equal(change.edits.length, 1);
  assert.equal(draft(change), train.replace('"back"', '"right"'));
  assert.equal(draft(propose('lamp', 'engine', 'back')), train.replace('place(part_wagon', 'place(part_engine'));
  assert.match(propose('wagon', 'lamp', 'right').reason, /cycle/);
  assert.match(propose('lamp', 'lamp', 'right').reason, /cycle/);
  const chain = setup(model(base + lamp + 'const C = sphere(1m).place(B, "left").namedPart("middle")\n' +
    'const D = box(1m, 1m, 1m).place(C, "back").namedPart("tip")', 'D, C, B, A'));
  assert.deepEqual(chain.propose().followers, ['middle', 'tip']);
  const indirect = setup(model(base + lamp + 'fn depth(s: Mesh) -> Length { return 1m }\n' +
    'const C = sphere(depth(B)).namedPart("indirect")', 'A, B, C'));
  assert.match(indirect.propose('lamp', 'indirect', 'right').reason, /cycle/);
});

test('checked bindings preserve escaped sides, parentheses, UTF-16 offsets, comments and CRLF', () => {
  const fragment = 'side = ("fr\\u006fnt"), // Source, "front"\r\n    anchor = (Source)';
  const text = [
    '// 🎛 Source, "front"', 'const Source = wheel(1m, 1m).namedPart("body/base")',
    'const Later = roundedBox(1m, 1m, 1m, 0.1m).namedPart("new-base")',
    'const Other = cone(1m, 1m).namedPart(key = "a/b").place(alignZ = 0, gap = 0m, ' + fragment + ')',
    'const Model = merge(meshes = [Other, Source, Later])', 'export Model to "model.glb"', '',
  ].join('\r\n');
  const { propose, draft } = setup(text);
  const keep = propose('a/b', 'new-base', 'front');
  assert.equal(keep.edits.length, 1);
  assert.equal(draft(keep), text.replace('anchor = (Source)', 'anchor = (Later)'));
  const both = propose('a/b', 'new-base', 'below');
  assert.deepEqual(both.edits.map(e => e.after), ['"below"', 'Later']);
  assert.equal(draft(both), draft(keep).replace('"fr\\u006fnt"', '"below"'));
  assert.deepEqual(setup(draft(both)).sheet.parts[0], { key: 'a/b', support: 'new-base', side: 'below' });
});

test('real demos distinguish passive rows, post-placement offsets and local function bodies', () => {
  const buoy = setup(fixture('release/agent-proof/fixed/buoy'));
  const change = buoy.propose('ivory_box', 'teal_cylinder', 'left');
  assert.equal(buoy.draft(change), buoy.sources.get('main.rg').replace('"right"', '"left"'));
  const robot = setup(fixture('release/agent-proof/spatial/assets/v1-t2e'));
  assert.deepEqual(robot.sheet.passive, ['copy1/feet', 'copy2/feet']);
  assert.deepEqual(robot.sheet.parts, [{ key: 'body' }, { key: 'eye', support: 'body', side: 'front' }]);
  assert.equal(robot.propose('eye', 'body', 'back').status, 'proposed');
  for (const [a, b] of [['copy1/feet', 'body'], ['feet', 'body'], ['eye', 'feet'], ['eye', 'copy1/feet']]) {
    assert.equal(robot.propose(a, b, 'left').status, 'declined');
  }
  const following = setup(model(base + lamp + 'const Row = sphere(1m).namedPart("peg").row(2).place(B, "above")', 'A, B, Row'));
  assert.match(following.propose().reason, /passive row/);
  const signal = setup(fixture('release/agent-proof/fixed/signal'));
  assert.match(signal.propose('signboard', 'base', 'left').reason, /offset/);
  const marquee = setup('use "flip.rg"\nconst Model = marquee(box(1m, 1m, 1m))\nexport Model to "model.glb"', {
    'flip.rg': fixture('examples/waymark/flip'),
  });
  assert.equal(marquee.propose('type', 'board', 'right').status, 'declined');
});

test('only direct, unique, emitted primitive relations with literal faces are eligible', () => {
  const expr = expression => model(base + 'const B = ' + expression);
  const named = 'sphere(1m).namedPart("lamp")';
  const bad = [
    model(base, 'A, A'), model(base, 'A, sphere(1m)'), model(base + lamp, 'B'),
    model(base + lamp, 'A, B.at(1m, 0m, 0m)'), model(base + lamp + 'const C = B', 'A, C'),
    expr('sphere(1m)'), expr('sphere(1m).namedPart("base")'), expr('sphere(1m).namedPart("bad/")'),
    expr(named + '.namedPart("other")'), expr(named + '.rotate(0deg, 0deg, 0deg)'),
    expr(named + '.place(A)'), expr(named + '.place(A, "center")'), expr(named + '.place(A, "unsupported")'),
    expr(named + '.place(A.paint("#223344"), "front")'), expr(named + '.place(A, "front").place(A, "back")'),
    expr(named + '.place(A, "front", 0.01m)'), expr(named + '.place(A, "front", alignX = 0.3)'),
    expr('sphere(1m).row(2).namedPart("lamp")'), expr(named + '.row(0)'),
    model(base + 'const label = "lamp"\nconst B = sphere(1m).namedPart(label)'),
    model(base + 'const side = "front"\nconst B = ' + named + '.place(A, side)'),
    model(base + 'const count = 2\nconst B = ' + named + '.row(count)'),
    model(base + 'const B = ' + named + '.row(2)\nconst C = sphere(1m).namedPart("copy1/lamp")', 'A, B, C'),
    model(base.replace('("base")', '("base").row(2)') + lamp),
  ];
  for (const text of bad) {
    const { sheet, propose } = setup(text);
    assert.deepEqual(sheet.parts, [], text);
    assert.deepEqual(propose(), { target: 'Model', status: 'declined', reason: sheet.reason });
  }
  const { propose } = setup(bench);
  for (const choice of [['base', 'lamp'], ['Lamp', 'base'], ['lamp', 'unknown'], ['lamp', 'base', 'front'],
    ['lamp', 'base', 'center'], ['lamp', 'base', 'right")'], ['lamp', 'A'], ['lamp', 'base, "left"']]) {
    assert.equal(propose(...choice).status, 'declined', JSON.stringify(choice));
  }
});

test('a sheet pins all modules, target and request, including preservation choices', () => {
  const main = 'use "parts.rg"\nexport Model to "model.glb"\nconst Extra = sphere(1m)\nexport Extra to "extra.glb"';
  const module = bench.replace('const Model', 'pub const Model').split('export Model')[0];
  const { project, sources, sheet, propose, request, draft } = setup(main, { 'parts.rg': module });
  const change = propose('lamp', 'base', 'back', ['Extra']);
  assert.equal(change.path, 'parts.rg');
  assert.equal(draft(change), module.replace('"front"', '"back"'));
  assert.equal(sources.get('main.rg'), main);
  assert.notEqual(propose().revision, change.revision);
  assert.notEqual(propose('lamp', 'base', 'below').revision, propose().revision);
  assert.equal(placementRevision(project, sources, 'Model', request()), propose().revision);
  for (const other of [controlSheet(project, sources, 'Model'), partSheet(project, sources, 'Model'), placementSheet(project, sources, 'Extra')]) {
    assert.throws(() => proposePlacement(project, sources, 'Model', { ...request(), sheetRevision: other.sheetRevision }), { code: 'RG411' });
  }
  const original = request();
  for (const name of ['main.rg', 'parts.rg']) {
    const fresh = new Map(sources).set(name, sources.get(name) + '// unrelated comment');
    assert.throws(() => proposePlacement(project, fresh, 'Model', original), { code: 'RG411' });
    assert.notEqual(placementRevision(project, fresh, 'Model', original), propose().revision);
  }
  assert.throws(() => proposePlacement({ ...project, manifest: {} }, sources, 'Model', original), { code: 'RG411' });
  const mixed = setup('use "part.rg"\n' + model(lamp), { 'part.rg': 'pub ' + base });
  assert.match(mixed.propose().reason, /one writable module/);
  const locked = new Map([['main.rg', main.replace('parts.rg', '@parts')], ['@parts/main.rg', module]]);
  const program = compile('main.rg', name => locked.get(name), undefined, () => '@parts/main.rg');
  const pkg = { program, target: name => program.exports.get(name), manifest: {} };
  assert.match(placementSheet(pkg, locked, 'Model').reason, /writable/);
  assert.equal(sheet.sheetRevision, change.sheetRevision);
});

test('reject unsafe data before reading getters, sparse choices or proxies', () => {
  const { project, sources, request } = setup(bench);
  let reads = 0;
  const get = () => { reads++; return 'lamp'; };
  for (const input of [undefined, null, {}, [], { ...request(), extra: true }, { ...request(), sheetRevision: 'bad' },
    { ...request(), child: [] }, { ...request(), support: 1 }, { ...request(), side: null },
    Object.create(request()), new Proxy(request(), { get }), Object.defineProperty(request(), 'child', { get }),
    ...[null, {}, Array(1), [1], ['Model', 'Model'], Array.from({ length: 33 }, (_, i) => 'X' + i),
      new Proxy([], { get }), Object.defineProperty(['Model'], '0', { get })]
      .map(preserveTargets => ({ ...request(), preserveTargets }))]) {
    assert.throws(() => proposePlacement(project, sources, 'Model', input), { code: 'RG429' });
    assert.throws(() => placementRevision(project, sources, 'Model', input), { code: 'RG429' });
  }
  assert.equal(reads, 0);
});

test('enforce the group, physical copy and edited byte limits and refuse invalid patch spans', () => {
  const many = model(base, Array(25).fill('A').join(', '));
  assert.match(setup(many).propose().reason, /24 parts/);
  const copies = n => setup(model(base + lamp + 'const R = sphere(1m).namedPart("r").row(' + n + ')', 'A, B, R'));
  assert.equal(copies(22).propose().status, 'proposed');
  assert.match(copies(23).propose().reason, /24 parts/);
  const full = bench + '//'.padEnd(256000 - Buffer.byteLength(bench), 'x');
  assert.equal(setup(full).propose('lamp', 'base', 'above').status, 'proposed');
  assert.match(setup(full.replace('"front"', '"back"') + 'x').propose('lamp', 'base', 'above').reason, /256,000/);
  const { propose } = setup(bench);
  const change = propose(), [edit] = change.edits;
  const both = setup(train).propose('lamp', 'engine', 'front');
  const altered = [{ ...both.edits[0], after: 'A, "left"' }, both.edits[1]];
  assert.throws(() => applyPlacementPatch(train, { ...both, edits: altered }), { code: 'RG411' });
  assert.throws(() => applyPlacementPatch(bench + '\n', change), { code: 'RG411' });
  assert.throws(() => applyPlacementPatch(bench, { ...change, declaration: 'missing' }), { code: 'RG411' });
  for (const edits of [[], [edit, edit], [{ ...edit, before: '"right"' }], [{ ...edit, offset: -1 }],
    [{ ...edit, offset: bench.indexOf('base'), before: 'base' }], [{ ...edit, after: '\uD800' }]]) {
    assert.throws(() => applyPlacementPatch(bench, { ...change, edits }), { code: 'RG411' });
  }
});

test('token checks reject a stale syntax tree even when supplied fresh source hashes', () => {
  const { project } = setup(bench);
  for (const text of [bench.replace('place(A', 'place(B'), bench.replace('"front"', '"above"'), bench.replace('"front"', '"left"')]) {
    const sources = new Map([['main.rg', text]]);
    const { sheetRevision } = placementSheet(project, sources, 'Model');
    const request = { sheetRevision, child: 'lamp', support: 'base', side: 'right' };
    assert.throws(() => proposePlacement(project, sources, 'Model', request), { code: 'RG411' });
  }
});
