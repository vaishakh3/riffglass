import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { openProject } from 'riffglass';
import { createAgent } from '../src/mcp/server.mjs';
import { initializeProject } from '../src/templates.mjs';

const cli = join(import.meta.dirname, '../bin/riffglass.mjs');
const target = 'Model', part = ['dial', 'diameter', 'by', '+20mm'];
const entry = [
  'const r: Length = control(0.1m, min = 0.05m, max = 0.2m, step = 0.01m)',
  'const ink: String = control("#814732")',
  'const Model = cylinder(r, 0.1m).paint(ink).namedPart("dial")',
  'export Model to "model.glb"',
  'video Film { sequence [Model.turntable(2s)] }',
  'export Film to "film.mp4" at 24fps', '',
].join('\n');

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-part-host-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const put = (path, bytes) => writeFileSync(join(root, path), bytes);
  put('main.rg', entry);
  return { root, put, current: () => readFileSync(join(root, 'main.rg'), 'utf8') };
}

test('CLI sheets drive JSON proposals and unsaved inspections without changing stdin', t => {
  const { root, put, current } = setup(t);
  const project = openProject(root);
  const run = (args, input = '') => spawnSync(process.execPath, [cli, ...args, '--project', root, '--json'], { input, encoding: 'utf8' });
  function data(args, input) {
    const result = run(args, input);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }
  const parts = data(['check', target, '--sheet', 'parts']);
  const controls = data(['check', target, '--sheet', 'controls']);
  assert.deepEqual(parts, project.partSheet(target));
  assert.deepEqual(controls, project.controlSheet(target));
  const request = { sheetRevision: parts.sheetRevision, part };
  const args = ['propose', target, '--input', 'request.json'];
  put('request.json', JSON.stringify(request));
  assert.deepEqual(data(args), project.proposeControl(target, request));
  assert.equal(data(['propose', target, '--input', '-'], JSON.stringify(request)).status, 'declined');
  assert.ok(!existsSync(join(root, 'build')));
  const result = data(['inspect', target, '--input', 'request.json', '--compare', '--size', '96x96', '--views', 'quarter']);
  assert.equal(result.after, '0.11m');
  assert.ok(result.comparison.changedPixels[0] > 0);
  assert.ok(existsSync(join(root, result.inspection.output)));
  put('request.json', JSON.stringify({ sheetRevision: controls.sheetRevision, selection: ['main.rg#r', 0.11] }));
  assert.deepEqual(data(args), project.proposeControl(target, request));
  for (const [input, code] of [['"Set r to 12 cm"', 'RG429'], ['{', 'RG403'], [Buffer.from([255]), 'RG403'], [' '.repeat(32769), 'RG401']]) {
    put('request.json', input);
    assert.equal(JSON.parse(run(args).stderr).code, code);
  }
  assert.equal(JSON.parse(run(['propose', target, '--input', '../request.json']).stderr).code, 'RG401');
  for (const invalid of [['check'], ['check', target, '--sheet', 'parts'], ['check', target, '--input', 'request.json'],
    ['check', target, '--dry-run'], ['inspect', target], args]) {
    assert.equal(run([...invalid, '--sheet', 'parts']).status, 2);
  }
  assert.equal(current(), entry);
});

async function connect(t, root, authoring) {
  const agent = createAgent(root, { authoring, allowWrite: true, controlSheet: true });
  const [wire, transport] = InMemoryTransport.createLinkedPair();
  const server = serveStdio(agent.factory, { transport });
  const mode = authoring ? { pin: '2026-07-28' } : 'legacy';
  const client = new Client({ name: 'part-test', version: '1' }, { versionNegotiation: { mode } });
  t.after(async () => { await client.close(); await server.close(); await agent.close(); });
  await client.connect(wire);
  const call = (name, args) => client.callTool({ name: 'riffglass_' + name, arguments: args });
  const check = (sheet = 'parts') => call('check', { target, sheet });
  const preview = request => call('control_preview', { target, request });
  return { check, preview, apply: args => call('control_apply', args) };
}

function data(reply) {
  assert.ok(reply.structuredContent?.ok, JSON.stringify(reply.content[0]));
  assert.ok(Buffer.byteLength(reply.content[0].text) <= 8192);
  return reply.structuredContent.data;
}

for (const authoring of [false, true]) {
  test((authoring ? 'focused' : 'standard') + ' MCP pins named edits to the sheet, control and reviewed value', async t => {
    const { root, current } = setup(t);
    const { check, preview, apply } = await connect(t, root, authoring);
    const sheet = data(await check());
    assert.deepEqual(sheet, openProject(root).partSheet(target));
    const request = { sheetRevision: sheet.sheetRevision, part };
    const controls = data(await check(true));
    assert.equal((await preview({ ...request, sheetRevision: controls.sheetRevision })).structuredContent.diagnostics[0].code, 'RG411');
    assert.equal((await preview({ sheetRevision: sheet.sheetRevision, selection: null })).structuredContent.diagnostics[0].code, 'RG411');
    const change = data(await preview(request));
    assert.equal(change.patch.after, '0.11m');
    assert.deepEqual(change.affectedTargets, ['Model', 'Film']);
    assert.deepEqual(data(await preview({ ...request, part: ['dial', 'radius', '11 cm'] })), change);
    assert.equal(data(await preview({ ...request, part: ['dial', 'color', '#223344'] })).apply.value, '#223344');
    for (const edit of [{ part: null }, { preserveTargets: ['Film'] }, { part: ['dial', 'radius', 'by', '1cm'] }]) {
      assert.equal(data(await preview({ ...request, ...edit })).status, 'declined');
    }
    for (const invalid of [[], ['dial', 'radius', 1], ['dial', 'radius', 'to', '1cm'], ['dial', 'color', 'by', '+1m'],
      ['dial', 'color', '#123'], ['dial', 'width', '1'.repeat(65)], ['../dial', 'radius', '1cm'], [...part, 'x']]) {
      assert.ok((await preview({ ...request, part: invalid })).isError);
    }
    assert.ok((await preview({ ...request, selection: null })).isError);
    assert.ok((await apply({ target, request })).isError);
    assert.equal((await apply({ ...change.apply, value: 0.12 })).structuredContent.diagnostics[0].code, 'RG411');
    assert.equal(current(), entry);
    assert.ok(data(await apply(change.apply)).applied);
    assert.equal(current(), entry.replace('control(0.1m,', 'control(0.11m,'));
    assert.equal((await preview(request)).structuredContent.diagnostics[0].code, 'RG411');
  });
}

test('part sheets reject oversized replies and previews that cannot be applied through MCP', async t => {
  const { root, put } = setup(t);
  const { check, preview } = await connect(t, root, false);
  for (const source of [entry.replace(/\br\b/g, 'r'.repeat(505)), entry.replace('min =', ' '.repeat(4300) + 'min =')]) {
    put('main.rg', source);
    const { sheetRevision } = data(await check());
    assert.equal((await preview({ sheetRevision, part })).structuredContent.diagnostics[0].code, 'RG429');
  }
  put('main.rg', entry + Array.from({ length: 50 }, (_, i) => {
    const name = 'Copy' + 'X'.repeat(86) + i;
    return `const ${name} = Model\nexport ${name} to "copy${i}.glb"\n`;
  }).join(''));
  assert.equal(openProject(root).partSheet(target).rows[0][4].length, 51);
  assert.equal((await check()).structuredContent.diagnostics[0].code, 'RG429');
});
