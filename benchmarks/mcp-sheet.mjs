// One Desk duration edit, repeated on fresh projects. The stdio router runs
// in memory, with writes enabled and jobs disabled. No model or media render.
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { composeModel } from '../src/api.mjs';
import { createAgent } from '../src/mcp/server.mjs';
import { hash, version } from '../src/project.mjs';
import { measureArguments } from './campaign.mjs';

const { values: { tokens } } = parseArgs({ options: { tokens: { type: 'string' } } });
const fixture = path => new URL('../' + path, import.meta.url);
const desk = readFileSync(fixture('docs/examples/desk.json'));
const task = { target: 'Film', id: 'main.rg#duration', unit: 's', before: 4, value: 5, controls: 37 };
const digest = /^[a-f0-9]{64}$/;
const packageVersion = (name, path = '../package.json') => JSON.parse(readFileSync(new URL(path, import.meta.resolve(name)))).version;
const versions = { node: process.version, riffglass: version, client: packageVersion('@modelcontextprotocol/client'),
  server: packageVersion('@modelcontextprotocol/server'), zod: packageVersion('zod', './package.json') };

function setup(root) {
  const plan = JSON.parse(desk);
  assert.equal(plan.duration, task.before);
  const before = composeModel(plan);
  const after = composeModel({ ...plan, duration: task.value });
  assert.equal(after, before.replace('control(4s,', 'control(5s,'));
  assert.notEqual(after, before);
  for (const file of ['riffglass.json', 'riffglass.lock.json']) {
    copyFileSync(fixture('templates/asset/' + file), join(root, file));
  }
  writeFileSync(join(root, 'main.rg'), before);
  const snapshot = () => Object.fromEntries(readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(entry => !entry.isDirectory()).map(entry => {
      assert.ok(entry.isFile());
      const file = join(entry.parentPath, entry.name);
      return [relative(root, file), hash(readFileSync(file))];
    }));
  const initial = snapshot();
  function checkDisk(text) {
    const files = snapshot();
    // Only apply can leave a released writer lease on the fresh project.
    if (text === after) {
      const ticket = join('build', '_mcp-jobs', 'lease', '00000000000000000001.json');
      if (Object.hasOwn(files, ticket)) {
        assert.equal(JSON.parse(readFileSync(join(root, ticket))).released, true);
        delete files[ticket];
      }
    }
    assert.deepEqual(files, { ...initial, 'main.rg': hash(text) });
  }
  return { before, after, checkDisk };
}

async function measureEdit(protocol, authoring, controlSheet) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-mcp-sheet-'));
  const mode = protocol === '2025-11-25' ? 'legacy' : { pin: protocol };
  const client = new Client({ name: 'mcp-sheet-meter', version: '1' }, { versionNegotiation: { mode } });
  const [wire, transport] = InMemoryTransport.createLinkedPair();
  const agent = createAgent(root, { authoring, controlSheet, allowWrite: true });
  const server = serveStdio(agent.factory, { transport });
  const calls = [];
  async function call(tool, args) {
    const request = { name: 'riffglass_' + tool, arguments: args };
    const result = await client.callTool(request, { timeout: 120_000 });
    const reply = result.structuredContent;
    assert.ok(reply?.ok, JSON.stringify(result.content[0]));
    assert.deepEqual(reply, JSON.parse(result.content[0].text));
    calls.push({ tool, request, reply });
    return reply.data;
  }
  try {
    const { before, after, checkDisk } = setup(root);
    await client.connect(wire);
    assert.equal(client.getNegotiatedProtocolVersion(), protocol);
    const catalog = (await client.listTools()).tools.map(({ name, inputSchema: parameters, description }) =>
      ({ type: 'function', function: { name, parameters, description } }));
    const { target, id, value } = task;
    const query = controlSheet ? { sheet: true } : authoring ? { controls: 'duration' } : {};
    const found = await call('check', { target, ...query });
    checkDisk(before);
    const rows = controlSheet ? found.rows : found.controls;
    assert.equal(rows.length, controlSheet || !authoring ? task.controls : 1);
    const matches = rows.filter(row => (controlSheet ? row[0] : row.id) === id);
    assert.equal(matches.length, 1);
    const [row] = matches;
    const current = controlSheet ? [row[1], row[2], row[3].unit] : [row.type, row.value, row.unit];
    assert.deepEqual(current, ['Time', task.before, task.unit]);
    const input = controlSheet
      ? { target, request: { sheetRevision: found.sheetRevision, selection: [id, value] } }
      : { target, id, value, expectedSha256: row.sha256 ?? found.revisions[row.path], fingerprint: found.fingerprint };
    const draft = await call('control_preview', input);
    checkDisk(before);
    if (controlSheet) {
      assert.match(found.sheetRevision, digest);
      assert.equal(draft.status, 'proposed');
      assert.deepEqual(draft.affectedTargets, [target]);
      assert.deepEqual([draft.patch.before, draft.patch.after], ['4s', '5s']);
      assert.match(draft.apply.revision, digest);
    } else {
      assert.equal(draft.applied, false);
      assert.equal(draft.sha256, hash(after));
    }
    const edit = controlSheet ? draft.apply : input;
    assert.deepEqual([edit.target, edit.id, edit.value, edit.expectedSha256], [target, id, value, hash(before)]);
    const saved = await call('control_apply', edit);
    assert.equal(saved.applied, true);
    assert.equal(saved.sha256, hash(after));
    assert.equal(saved.fingerprint, controlSheet ? edit.previewFingerprint : draft.fingerprint);
    assert.match(saved.fingerprint, digest);
    assert.match(edit.fingerprint, digest);
    assert.notEqual(saved.fingerprint, edit.fingerprint);
    checkDisk(after);
    const evidence = { beforeSha256: hash(before), afterSha256: saved.sha256,
      beforeFingerprint: edit.fingerprint, afterFingerprint: saved.fingerprint };
    return { protocol, authoring, controlSheet, rows: rows.length, catalog, evidence, calls };
  } finally {
    try { await client.close(); await server.close(); await agent.close(); }
    finally { rmSync(root, { recursive: true, force: true }); }
  }
}

const samples = [];
for (const protocol of ['2025-11-25', '2026-07-28']) {
  for (const authoring of [false, true]) {
    for (const sheet of [false, true]) {
      const sample = await measureEdit(protocol, authoring, sheet);
      if (samples.length) assert.deepEqual(sample.evidence, samples[0].evidence);
      if (sheet) {
        const names = run => run.catalog.map(entry => entry.function.name);
        assert.deepEqual(names(sample), names(samples.at(-1)));
      }
      samples.push(sample);
    }
  }
}

// Count each compact JSON argument and structured reply once. Catalog size
// is separate since tools can be cached or re-sent for each model request.
const measure = measureArguments(tokens);
const sum = entries => Object.fromEntries(Object.keys(entries[0]).map(unit =>
  [unit, entries.reduce((total, entry) => total + entry[unit], 0)]));
const runs = samples.map(({ protocol, authoring, controlSheet, rows, catalog, calls }) => {
  const messages = calls.map(({ tool, request, reply }) => ({ tool, request: measure(request), reply: measure(reply) }));
  const request = sum(messages.map(m => m.request)), reply = sum(messages.map(m => m.reply));
  const schema = tool => measure(catalog.find(entry => entry.function.name === 'riffglass_' + tool));
  return { protocol, authoring, controlSheet, rows, tools: catalog.length, catalog: measure(catalog),
    checkSchema: schema('check'), previewSchema: schema('control_preview'),
    request, reply, total: sum([request, reply]), calls: messages };
});
console.log(JSON.stringify({ versions, tokenizer: tokens ? 'js-tiktoken@1.0.21/o200k_base' : null,
  task, planSha256: hash(desk), evidence: samples[0].evidence, runs }, null, 2));
