import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { initializeProject } from '../src/templates.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { patchInput, sectionInput } from '../src/workspace-input.mjs';
import { hash } from '../src/project.mjs';

const path = 'main.rg';
const code = [
  '// ☁ keep the leading comment, including 雪',
  'pub const ink = "#773355"; const same = "#773355" // #773355',
  'asset Tile() -> Mesh {',
  '    let edge = 1m // keep',
  '    return box(edge, edge, 0.2m).paint(ink)',
  '} // and the trailing comment',
  'const Label = "🙂"; const Part = Tile();',
  'export Part to "part.glb"',
  'video Show { sequence [Part.turntable(1s)] }',
  'export Show to "show.mp4" at 24fps',
  '',
].join('\r\n');
function start(t, text = code) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-section-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const file = join(root, path);
  writeFileSync(file, text);
  const service = projectService(root);
  const source = service.source(path);
  assert.equal(source.sha256, hash(text));
  return { root, file, service, saved: () => readFileSync(file, 'utf8'),
    args: { path, mode: 'replace', declaration: 'ink', find: '#773355', text: '#bb6644', expectedSha256: source.sha256, target: 'Show', frame: 11 } };
}

test('review and atomically save related edits resolved together on the original bytes', t => {
  const { service, args, saved } = start(t);
  const also = [
    { declaration: 'Tile', find: 'edge = 1m', text: 'edge = 0.6m' },
    { declaration: 'Label', find: '🙂', text: '☁' },
    { declaration: 'same', find: '#773355', text: '#113355' },
  ];
  const { frame, target, ...patch } = args;
  const draft = { ...patch, also };
  const request = { target, frames: [frame, 0], draft, size: '96x72' };
  const report = service.inspection(request).report;
  const expected = code.replace('#773355', args.text).replace('edge = 1m', 'edge = 0.6m').replace('🙂', '☁').replace('#773355', '#113355');
  assert.equal(report.draft.sha256, hash(expected));
  assert.equal(service.patch({ ...draft, target, also: also.toReversed() }).details.sha256, report.draft.sha256);
  assert.equal(saved(), code);
  const previewFingerprint = report.fingerprint;
  const applied = service.patch({ ...draft, previewFingerprint, target }, true).details;
  assert.equal(applied.applied, true);
  assert.equal(applied.fingerprint, previewFingerprint);
  assert.equal(saved(), expected);
  assert.equal(service.inspection({ ...request, draft: undefined }).report.sha256, report.sha256);
  assert.throws(() => service.patch({ ...draft, target }, true), { code: 'RG411' });
  assert.equal(saved(), expected);
});

test('no partial save if a replacement overlaps, chains, exceeds bounds, fails to compile or targets a missing declaration', t => {
  const { service, args, saved } = start(t);
  const edit = { declaration: 'Tile', find: 'edge = 1m', text: 'edge = 0.7m' };
  const reject = (patch, diagnostic) => {
    assert.throws(() => service.patch({ ...args, ...patch }, true), diagnostic ? { code: diagnostic } : /./);
    assert.equal(saved(), code);
  };
  for (const bad of [
    { find: '#773', text: 'x', declaration: 'ink' }, { find: args.find, text: 'x' },
    { find: 'ink = "#773355"', text: 'foo' }, { find: 'edge = 0.7m', text: 'x' },
    { find: '1m', text: 'x' }, { find: '🙂', text: '\ud800' },
    { ...edit, declaration: 'unknown' }, { ...edit, find: '' },
  ]) reject({ also: [edit, bad] }, 'RG447');
  reject({ also: [{ ...edit, text: '☁'.repeat(90_000) }] }, 'RG401');
  reject({ also: [{ ...edit, text: 'edge = )' }] });
  reject({ also: Array(16).fill(edit) }, 'RG447');
  reject({ also: [] }, 'RG447');
  reject({ mode: 'file', find: undefined, declaration: undefined, text: code, also: [edit] }, 'RG447');
  assert.throws(() => patchInput.parse({ ...args, also: [{ ...edit, path: 'other.rg' }] }));
  assert.throws(() => patchInput.parse({ ...args, also: Array(16).fill(edit) }));
});

test('inspect an unsaved change and pin the result across changes to a different module', t => {
  const source = 'use "palette.rg"\n' + code.replace('ink = "#773355"', 'ink = shade');
  const { root, service, saved } = start(t, source);
  const set = value => writeFileSync(join(root, 'palette.rg'), `pub const shade = "${value}"\n`);
  set('#773355');
  const target = 'Show';
  const view = { target, frames: [1, 6, 18], size: '128x72' };
  const draft = { path, mode: 'replace', declaration: 'Tile', find: 'edge = 1m', text: 'edge = 0.7m', expectedSha256: hash(source) };
  const before = service.inspection(view);
  const pending = service.inspection({ ...view, draft });
  assert.notEqual(before.report.sha256, pending.report.sha256);
  assert.notEqual(before.report.fingerprint, pending.report.fingerprint);
  assert.equal(pending.report.draft.applied, false);
  assert.equal(pending.report.draft.sha256, hash(source.replace(draft.find, draft.text)));
  assert.equal(saved(), source);
  const previewFingerprint = pending.report.fingerprint;
  assert.equal(service.patch({ ...draft, target }).details.fingerprint, previewFingerprint);
  assert.throws(() => service.patch({ ...draft, previewFingerprint }, true), { code: 'RG447' });
  assert.throws(() => service.patch({ ...draft, text: 'edge = 2m', target, previewFingerprint }, true), { code: 'RG426' });
  assert.throws(() => service.inspection({ ...view, draft: { ...draft, expectedSha256: 'f'.repeat(64) } }), { code: 'RG411' });
  assert.throws(() => service.inspection({ ...view, draft: { ...draft, path: '../main.rg' } }), { code: 'RG401' });
  assert.throws(() => service.inspection({ ...view, draft: { ...draft, mode: 'file', path: 'new.rg',
    text: 'const extra = 9', find: undefined, declaration: undefined, expectedSha256: null } }), { code: 'RG447' });
  assert.ok(!existsSync(join(root, 'new.rg')));
  set('#ffeecc');
  assert.throws(() => service.patch({ ...draft, target, previewFingerprint }, true), { code: 'RG426' });
  assert.throws(() => service.inspection({ ...view, draft, fingerprint: previewFingerprint }), { code: 'RG426' });
  assert.equal(saved(), source);
  set('#773355');
  const final = service.patch({ ...draft, target, previewFingerprint }, true);
  assert.equal(final.details.sha256, pending.report.draft.sha256);
  assert.equal(saved(), source.replace(draft.find, draft.text));
  assert.deepEqual(service.inspection(view).png, pending.png);
  assert.throws(() => service.patch({ ...draft, target, previewFingerprint }, true), { code: 'RG411' });
});

test('declaration spans cover pub, semicolons and internal comments with no unrelated bytes', t => {
  const { service } = start(t);
  assert.deepEqual(service.readSection({ path }), service.source(path));
  const read = args => service.readSection(sectionInput.parse({ path, ...args }));
  const tile = read({ declaration: 'Tile' });
  assert.deepEqual([tile.line, tile.endLine], [3, 6]);
  assert.ok(tile.text.includes(' // keep\r\n'));
  assert.ok(tile.text.endsWith('}'));
  assert.equal(read({ declaration: 'ink' }).text, 'pub const ink = "#773355";');
  assert.equal(read({ declaration: 'Part' }).text, 'const Part = Tile();');
  assert.equal(read({ declaration: 'Label' }).text, 'const Label = "🙂";');
  assert.equal(read({ fromLine: 4, lines: 1 }).text, '    let edge = 1m // keep\r\n');
  assert.equal(read({ fromLine: 4, lines: 2 }).nextLine, 6);
  const outline = read({ outline: true });
  assert.equal(outline.declarations.length, 8);
  assert.equal(outline.sha256, tile.sha256);
  assert.equal(outline.declarations.filter(x => x.name === 'Part').length, 2);
  assert.throws(() => read({ offset: 5 }), { code: 'RG447' });
  assert.throws(() => read({ declaration: 'ink', lines: 2 }), { code: 'RG447' });
  assert.throws(() => read({ fromLine: 99 }), { code: 'RG447' });
  assert.throws(() => read({ declaration: 'unknown' }), { code: 'RG447' });
  assert.throws(() => read({ declaration: 'Tile', outline: true }), { code: 'RG447' });
  assert.throws(() => read({ fromLine: 0 }));
});

test('a local change can be evaluated and pictured before committing the checked bytes', t => {
  const { service, args, saved } = start(t);
  const proposal = service.patch(args);
  assert.equal(saved(), code);
  assert.equal(proposal.details.frames, 24);
  assert.equal(proposal.details.applied, false);
  assert.equal(proposal.details.picture.quality, 'layout');
  assert.equal(proposal.bytes.readUInt32BE(16), 320);
  const changed = service.patch(args, true);
  assert.equal(changed.details.applied, true);
  assert.equal(saved(), code.replace('#773355', '#bb6644'));
  assert.equal(changed.details.sha256, hash(saved()));
  assert.equal(changed.details.sha256, proposal.details.sha256);
  assert.ok(changed.bytes.equals(proposal.bytes));
  const after = service.frame('Show', 11, 320, 180, changed.details.fingerprint, 'layout');
  assert.ok(changed.bytes.equals(after.bytes));
  assert.throws(() => service.patch(args, true), error => {
    assert.equal(error.code, 'RG411');
    assert.equal(error.context.currentSha256, changed.details.sha256);
    assert.equal(error.context.excerpt, 'pub const ink = "#bb6644";');
    assert.equal(error.context.line, '2');
    return true;
  });
  const undone = service.patch({ ...args, find: args.text, text: args.find, expectedSha256: changed.details.sha256 }, true);
  assert.equal(undone.details.sha256, hash(code));
  assert.equal(saved(), code);
});

test('no write on ambiguous or empty find, duplicate source matches, stale version, bad token, runtime failure or missing frame', t => {
  const { service, args, saved } = start(t);
  for (const [patch, error] of [
    [{ declaration: undefined }, 'RG447'], [{ find: '' }, 'RG447'], [{ mode: 'append' }, 'RG447'],
    [{ find: 'missing' }, 'RG447'], [{ text: '\ud800' }, 'RG447'], [{ text: 'bad"' }, 'RG100'],
    [{ target: undefined }, 'RG447'], [{ target: 'Part' }, 'RG404'], [{ target: 'NotFound' }, 'RG404'],
    [{ frame: 24 }, 'RG307'], [{ declaration: 'Tile', find: '1m', text: '0m' }, 'RG302'],
    [{ expectedSha256: null }, 'RG411'], [{ expectedSha256: 'f'.repeat(64) }, 'RG411'],
  ]) {
    assert.throws(() => service.patch({ ...args, ...patch }, true), { code: error });
    assert.equal(saved(), code);
  }
  const overlapping = start(t, 'const a = "xxx"');
  assert.throws(() => overlapping.service.patch({ path, expectedSha256: hash('const a = "xxx"'), mode: 'replace',
    find: 'xx', text: 'y' }, true), { code: 'RG447' });
  assert.equal(overlapping.saved(), 'const a = "xxx"');
});

test('append and create are explicit, revision-guarded and confined to portable project paths', t => {
  const { root, file, service, saved } = start(t);
  const next = { path, expectedSha256: hash(code), mode: 'append', text: 'const N = 9\r\n', target: 'Part' };
  const changed = service.patch(next, true);
  assert.equal(changed.details.triangles, 12);
  assert.equal(saved(), code + next.text);
  const draft = { path: 'kit/new.rg', mode: 'file', expectedSha256: null, text: 'pub const N = 12\n' };
  assert.throws(() => service.patch({ ...draft, target: 'Part' }, true), { code: 'RG447' });
  assert.throws(() => service.patch({ ...draft, mode: 'append' }, true), { code: 'RG447' });
  assert.equal(existsSync(join(root, 'kit/new.rg')), false);
  assert.equal(service.patch(draft, true).details.reachable, false);
  assert.throws(() => service.patch(draft, true), { code: 'RG411' });
  for (const path of ['../x.rg', 'packages/objects/x.rg', 'notes.txt', '@foo/file.rg', 'C:/foo.rg']) {
    assert.throws(() => service.patch({ ...draft, path }, true), { code: 'RG401' });
  }
  if (process.platform !== 'win32') {
    symlinkSync(file, join(root, 'link.rg'));
    assert.throws(() => service.patch({ ...draft, path: 'link.rg', expectedSha256: hash(saved()) }, true), { code: 'RG401' });
  }
  assert.throws(() => patchInput.parse({ ...draft, apply: true }));
  assert.throws(() => patchInput.parse({ ...draft, expectedSha256: undefined }));
  assert.equal(saved(), code + next.text);
});

test('outlines page through large modules and line ranges still work with broken syntax', t => {
  const text = Array.from({ length: 113 }, (_, i) => 'const a' + i + ' = ' + i).join('\n');
  const { service, file } = start(t, text);
  const first = service.readSection({ path, outline: true });
  assert.equal(first.total, 113);
  assert.equal(first.nextOffset, 48);
  assert.equal(service.readSection({ path, outline: true, offset: first.nextOffset }).declarations[0].name, 'a48');
  writeFileSync(file, 'const A = (\n');
  assert.throws(() => service.readSection({ path, outline: true }), { code: 'RG101' });
  const bad = service.readSection({ path, fromLine: 1 });
  assert.equal(bad.text, 'const A = (\n');
  assert.ok(service.patch({ path, mode: 'replace', text: '1', find: '(', expectedSha256: bad.sha256 }, true).details.applied);
});
