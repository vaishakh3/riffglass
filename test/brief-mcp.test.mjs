import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { draftModel } from '../src/brief.mjs';
import { composeModel, layoutModel } from '../src/model-plan.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { initializeProject } from '../src/templates.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const text = 'A wide box base (#ab3467) and two pale spheres (#f5efda) above it. Overall height 75 cm.';
const path = 'main.rg';
const hash = value => createHash('sha256').update(value).digest('hex');

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-brief-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  initializeProject(root, 'asset');
  return root;
}

async function session(root, protocol, ...flags) {
  const transport = new StdioClientTransport({ command: process.execPath, stderr: 'pipe', env: { TMPDIR: tmpdir() },
    args: [cli, 'mcp', '--project', root, ...flags] });
  const mode = protocol === '2025-11-25' ? 'legacy' : { pin: protocol };
  const client = new Client({ name: 'brief-test', version: '1' }, { versionNegotiation: { mode } });
  await client.connect(transport);
  assert.equal(client.getNegotiatedProtocolVersion(), protocol);
  const call = (name, args) => client.callTool({ name: 'riffglass_' + name, arguments: args });
  async function success(name, args) {
    const { structuredContent, content } = await call(name, args);
    assert.ok(structuredContent?.ok, JSON.stringify(structuredContent?.diagnostics ?? content[0]));
    const data = structuredContent.data;
    const png = name === 'inspect' ? data.sha256 : data.picture?.sha256;
    if (png) {
      assert.equal(content[1].mimeType, 'image/png');
      assert.equal(hash(Buffer.from(content[1].data, 'base64')), png);
    }
    return data;
  }
  async function error(name, args, code) {
    const response = await call(name, args);
    assert.equal(response.isError, true);
    if (code) {
      const diagnostic = response.structuredContent?.diagnostics[0];
      assert.equal(diagnostic?.code, code, JSON.stringify(response.content[0]));
      return diagnostic;
    }
  }
  return { client, error, success };
}

test('a read-only brief preview, contact sheet and revision-locked save agree across MCP protocols', async t => {
  const root = workspace(t);
  const current = () => readFileSync(join(root, path), 'utf8');
  const old = current();
  const draft = { path, expectedSha256: hash(old), mode: 'brief', text };
  const request = { ...draft, target: 'Film', frame: 0 };
  const expected = composeModel(draftModel(text).plan);
  const reference = JSON.parse(execFileSync(process.execPath, [cli, 'reference', 'brief', '--json']));
  assert.ok(reference.guide.includes(text));
  assert.match(reference.guide, /previewFingerprint/);
  const reader = await session(root, '2026-07-28', '--authoring');
  let preview, sheet;
  try {
    const tools = (await reader.client.listTools()).tools;
    assert.ok(!tools.some(tool => tool.name === 'riffglass_patch_apply'));
    assert.deepEqual(await reader.success('reference', { query: 'brief' }), reference);
    preview = await reader.success('patch_preview', request);
    assert.equal(preview.applied, false);
    assert.equal(preview.frames, 48);
    assert.equal(preview.sha256, hash(expected));
    assert.equal(preview.previousSha256, draft.expectedSha256);
    assert.equal(preview.text, undefined);
    const model = await reader.success('inspect', { target: 'Model', size: '96x96', views: ['quarter'], draft });
    assert.equal(model.parts.length, 3);
    assert.equal(model.draft.sha256, preview.sha256);
    sheet = await reader.success('inspect', { target: 'Film', size: '96x96', frames: [0, 6],
      fingerprint: preview.fingerprint, draft });
    assert.notEqual(sheet.fingerprint, model.fingerprint);
    assert.equal(sheet.fingerprint, preview.fingerprint);
    assert.equal(sheet.draft.applied, false);
    assert.equal(sheet.draft.sha256, preview.sha256);
    assert.equal(current(), old);
    assert.equal(existsSync(join(root, 'build')), false);
  } finally { await reader.client.close(); }

  const writer = await session(root, '2025-11-25', '--allow-write');
  try {
    assert.deepEqual(await writer.success('reference', { query: 'brief', compact: true }), reference);
    const reviewed = { ...draft, target: 'Film', previewFingerprint: sheet.fingerprint };
    await writer.error('patch_apply', draft, 'RG447');
    await writer.error('patch_apply', request, 'RG447');
    await writer.error('patch_apply', { ...draft, previewFingerprint: sheet.fingerprint }, 'RG447');
    await writer.error('patch_apply', { ...reviewed, target: 'Model' }, 'RG426');
    await writer.error('patch_apply', { ...reviewed, text: text.replace('#f5efda', '#1177aa') }, 'RG426');
    await writer.error('patch_apply', { ...reviewed, expectedSha256: null }, 'RG411');
    await writer.error('patch_apply', { ...reviewed, previewFingerprint: 'malformed' });
    await writer.error('patch_preview', reviewed);
    for (const invalid of [{ declaration: 'Model' }, { find: 'part' }, { also: [{ find: 'a', text: 'b' }] }]) {
      await writer.error('patch_apply', { ...reviewed, ...invalid }, 'RG447');
    }
    const bad = await writer.error('patch_apply', { ...reviewed, text: 'A box (#abc)' }, 'RG448');
    assert.equal(bad.context.kind, 'model-brief');
    assert.equal(bad.context.start, '7');
    assert.equal(bad.context.end, '11');
    assert.equal(current(), old);
    const saved = await writer.success('patch_apply', reviewed);
    assert.equal(current(), expected);
    assert.equal(saved.applied, true);
    assert.equal(saved.fingerprint, preview.fingerprint);
    assert.equal(saved.sha256, sheet.draft.sha256);
    const conflict = await writer.error('patch_apply', reviewed, 'RG411');
    assert.equal(conflict.context.currentSha256, saved.sha256);
    await writer.error('patch_preview', request, 'RG411');
    await writer.error('inspect', { target: 'Model', draft }, 'RG411');
    assert.equal(current(), expected);
    assert.deepEqual(readdirSync(join(root, 'build')), ['_mcp-jobs']);
  } finally { await writer.client.close(); }
});

test('a named layout produces one editable module through the CLI, MCP inspection and a reviewed save', async t => {
  const root = workspace(t);
  const current = () => readFileSync(join(root, path), 'utf8');
  const original = current();
  const run = (args, input) => execFileSync(process.execPath, [cli, ...args], { cwd: root, input, encoding: 'utf8' });
  const reference = JSON.parse(run(['reference', 'layoutModel', '--json']));
  assert.ok(Buffer.byteLength(reference.guide) < 1200);
  const text = reference.guide.split('\n').find(line => line.startsWith('{'));
  const plan = layoutModel(JSON.parse(text)), expected = composeModel(plan);
  writeFileSync(join(root, 'parts.json'), text);
  const output = run(['layout', 'parts.json']);
  assert.deepEqual(JSON.parse(output), plan);
  assert.deepEqual(JSON.parse(run(['layout', '-', '--json'], text.padEnd(32768))), { plan });
  assert.equal(run(['compose', '-'], output), expected);
  assert.equal(current(), original);

  const { client, success, error } = await session(root, '2026-07-28', '--authoring', '--allow-write');
  try {
    assert.deepEqual(await success('reference', { query: 'layoutModel' }), reference);
    const draft = { path, mode: 'layout', text, expectedSha256: hash(original) };
    const target = 'Model';
    const preview = await success('patch_preview', { ...draft, target });
    assert.equal(preview.sha256, hash(expected));
    const model = await success('inspect', { draft, target, contacts: true, views: ['quarter'], size: '96x96' });
    assert.deepEqual(model.parts, ['deck', 'copy1/foot', 'copy2/foot']);
    assert.deepEqual(model.contacts.counts, { touch: 2, gap: 1 });
    assert.equal(model.fingerprint, preview.fingerprint);
    const save = { ...draft, target, previewFingerprint: model.fingerprint };
    await error('patch_apply', { ...draft, target }, 'RG447');
    await error('patch_apply', { ...save, path: 'other.rg', expectedSha256: null }, 'RG447');
    await error('patch_apply', { ...save, text: text.replace('#1366bb', '#224488') }, 'RG426');
    await error('patch_apply', { ...save, text: JSON.stringify(plan) }, 'RG446');
    await error('patch_apply', { ...save, text: 'é'.repeat(16385) }, 'RG446');
    assert.equal(current(), original);
    assert.equal((await success('patch_apply', save)).sha256, model.draft.sha256);
    assert.equal(current(), expected);
    const checked = await success('check', { target });
    assert.ok(checked.controls.some(control => control.id === 'main.rg#color_foot'));
    await error('patch_apply', save, 'RG411');
  } finally { await client.close(); }
});

test('brief bounds, unsupported requests and malformed Unicode fail before source replacement', t => {
  const root = workspace(t);
  const project = projectService(root);
  const original = project.source(path);
  const request = { mode: 'brief', path, expectedSha256: original.sha256, target: 'Model', text };
  const preview = project.patch(request);
  const previewFingerprint = preview.details.fingerprint;
  for (const input of ['', 'A box', 'Twenty boxes (#101010) and five spheres (#000000)',
    'A box (#1074ff) or a cone (#77aa00)', text + 'é'.repeat(4096), '. '.repeat(1025)]) {
    assert.throws(() => project.patch({ ...request, text: input, previewFingerprint }, true), { code: 'RG448' });
  }
  assert.throws(() => project.patch({ ...request, text: '\ud800', previewFingerprint }, true), { code: 'RG447' });
  assert.throws(() => project.patch({ ...request, frame: 1, previewFingerprint }, true), { code: 'RG404' });
  assert.throws(() => project.patch({ ...request, path: '../outside.rg', expectedSha256: null, previewFingerprint }, true), { code: 'RG401' });
  assert.deepEqual(project.source(path), original);
  const saved = project.patch({ ...request, previewFingerprint }, true);
  assert.equal(saved.details.fingerprint, previewFingerprint);
  assert.equal(saved.details.sha256, preview.details.sha256);
});

test('an existing target cannot authorize replacing an imported module or a missing unrelated file', t => {
  const root = workspace(t);
  const other = 'side.rg';
  writeFileSync(join(root, other), 'const Inner = 4\n');
  writeFileSync(join(root, path), 'use "side.rg"\nconst Model = box(1m, 1m, 1m)\nexport Model to "model.glb"\n');
  const project = projectService(root);
  const original = project.source(other);
  const input = { path: other, mode: 'brief', expectedSha256: original.sha256, text };
  const previewFingerprint = project.inspect('Model').fingerprint;
  assert.throws(() => project.inspection({ target: 'Model', draft: input }), { code: 'RG447' });
  assert.throws(() => project.patch({ ...input, target: 'Model', previewFingerprint }, true), { code: 'RG447' });
  assert.throws(() => project.patch({ ...input, target: 'Model', previewFingerprint,
    path: 'new.rg', expectedSha256: null }, true), { code: 'RG447' });
  assert.deepEqual(project.source(other), original);
  assert.equal(existsSync(join(root, 'new.rg')), false);
});

test('null creates only the missing entry and a race cannot replace a newly created source', t => {
  const root = workspace(t);
  const config = join(root, 'riffglass.json');
  const entry = 'new.rg';
  writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config)), entry }));
  const project = projectService(root);
  const input = { mode: 'brief', path: entry, text, expectedSha256: null, target: 'Model' };
  const preview = project.patch(input);
  assert.equal(existsSync(join(root, entry)), false);
  const save = { ...input, previewFingerprint: preview.details.fingerprint };
  writeFileSync(join(root, entry), '// Another author created this file.\n');
  assert.throws(() => project.patch(save, true), { code: 'RG411' });
  assert.match(project.source(entry).text, /Another author/);
  rmSync(join(root, entry));
  assert.equal(project.patch(save, true).details.sha256, preview.details.sha256);
});

test('a symlink entry is never replaced or written through by a brief', { skip: process.platform === 'win32' }, t => {
  const root = workspace(t);
  const config = join(root, 'riffglass.json');
  const entry = 'alias.rg';
  writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config)), entry }));
  symlinkSync(path, join(root, entry));
  const project = projectService(root);
  const original = project.source(path);
  const input = { mode: 'brief', path: entry, text, expectedSha256: original.sha256, target: 'Model' };
  const preview = project.patch(input);
  assert.throws(() => project.patch({ ...input, previewFingerprint: preview.details.fingerprint }, true), { code: 'RG401' });
  assert.deepEqual(project.source(path), original);
  assert.deepEqual(project.source(entry).text, original.text);
});
