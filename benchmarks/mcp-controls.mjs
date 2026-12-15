// Cost of three checked edits, with and without a focused control lookup.
// Both clients know the target and desired setting, with no source cache.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { composeModel } from '../src/api.mjs';
import { hash } from '../src/project.mjs';
import { measureArguments } from './campaign.mjs';

const current = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const desk = composeModel(JSON.parse(readFileSync(new URL('../docs/examples/desk.json', import.meta.url))));
const cases = [
  { target: 'Film', total: 37, query: 'lamp_color', value: '#a03656', firstPage: true },
  { target: 'Film', total: 37, query: 'duration', value: 5 },
  { target: 'Tiles', total: 256, query: 'ink31', path: 'row7.rg', value: '#7e386e' },
];

function createProject(root, target) {
  mkdirSync(root);
  for (const file of ['riffglass.json', 'riffglass.lock.json']) {
    copyFileSync(new URL('../templates/asset/' + file, import.meta.url), join(root, file));
  }
  if (target === 'Film') return writeFileSync(join(root, 'main.rg'), desk);
  // Eight modules share private names. Select the final tile by source path.
  const rows = Array.from({ length: 8 }, (_, i) => {
    const ids = Array.from({ length: 32 }, (_, n) => 'ink' + n);
    const fields = ids.map(id => 'const ' + id + ': String = control("#8bdad6")');
    const tiles = ids.map((id, n) => `box(1m, 0.2m, 1m).paint(${id}).at(${n}m, 0m, ${i}m)`);
    const source = fields.join('\n') + '\npub const row' + i + ' = merge([' + tiles.join(', ') + '])\n';
    writeFileSync(join(root, 'row' + i + '.rg'), source);
    return 'row' + i;
  });
  writeFileSync(join(root, 'main.rg'), rows.map(row => 'use "' + row + '.rg"\n').join('') +
    'const Tiles = merge([' + rows.join(', ') + '])\nexport Tiles to "tiles.glb"\n');
}

async function edit(root, cli, protocol, filtered, task, measure) {
  const { target, total, query, value, path = 'main.rg', firstPage } = task;
  createProject(root, target);
  const transport = new StdioClientTransport({ command: process.execPath, stderr: 'inherit', env: { TMPDIR: tmpdir() },
    args: [cli, 'mcp', '--project', root, '--authoring', '--allow-write'] });
  const mode = protocol === '2025-11-25' ? 'legacy' : { pin: protocol };
  const client = new Client({ name: 'controls-benchmark', version: '1' }, { versionNegotiation: { mode } });
  const calls = [];
  async function call(suffix, args) {
    const input = { name: 'riffglass_' + suffix, arguments: args };
    const output = (await client.callTool(input, { timeout: 120_000 })).structuredContent;
    assert.ok(output?.ok, JSON.stringify(output?.diagnostics));
    calls.push({ tool: suffix, request: measure(input), reply: measure(output) });
    return output.data;
  }
  try {
    await client.connect(transport);
    assert.equal(client.getNegotiatedProtocolVersion(), protocol);
    const catalog = (await client.listTools()).tools.map(({ name, inputSchema: parameters, description }) =>
      ({ type: 'function', function: { name, parameters, description } }));
    const check = catalog.find(t => t.function.name === 'riffglass_check');
    const checked = await call('check', filtered ? { target, controls: query } : firstPage ? { target } : { target, detail: true });
    if (!filtered) assert.equal(checked.controlsTotal ?? checked.controls.length, total);
    const matches = checked.controls.filter(c => c.path === path && c.id.includes(query));
    assert.equal(matches.length, 1);
    const { id, sha256 } = matches[0];
    const args = { target, id, value, expectedSha256: sha256 ?? checked.revisions[path], fingerprint: checked.fingerprint };
    const file = join(root, path);
    assert.equal(args.expectedSha256, hash(readFileSync(file)));
    const draft = await call('control_preview', args);
    assert.equal(draft.applied, false);
    assert.equal(args.expectedSha256, hash(readFileSync(file)));
    const applied = await call('control_apply', args);
    assert.equal(applied.applied, true);
    assert.equal(applied.fingerprint, draft.fingerprint);
    assert.equal(applied.sha256, draft.sha256);
    assert.equal(applied.sha256, hash(readFileSync(file)));
    const sum = side => Object.fromEntries(Object.keys(calls[0][side]).map(unit => [unit,
      calls.reduce((n, call) => n + call[side][unit], 0)]));
    const request = sum('request'), reply = sum('reply');
    return { schema: measure(check), catalog: measure(catalog), request, reply,
      total: Object.fromEntries(Object.keys(request).map(k => [k, request[k] + reply[k]])),
      id, fingerprint: applied.fingerprint, revision: applied.sha256, calls };
  } finally {
    await client.close();
  }
}

const { values: { before, tokens } } = parseArgs({ options: { before: { type: 'string' }, tokens: { type: 'string' } } });
const baseline = before ? resolve(before, 'bin/riffglass.mjs') : current;
const measure = measureArguments(tokens);
const runs = [];
const home = mkdtempSync(join(tmpdir(), 'riffglass-control-cost-'));
try {
  for (const protocol of ['2025-11-25', '2026-07-28']) {
    for (const task of cases) {
      const original = await edit(join(home, 'before-' + runs.length), baseline, protocol, false, task, measure);
      const search = await edit(join(home, 'after-' + runs.length), current, protocol, true, task, measure);
      for (const key of ['id', 'fingerprint', 'revision']) assert.equal(original[key], search[key], key);
      assert.ok(search.total.bytes < original.total.bytes);
      runs.push({ protocol, task, original, search });
      console.error(protocol, task.query, original.total, search.total);
    }
  }
} finally {
  rmSync(home, { recursive: true, force: true });
}
console.log(JSON.stringify({ tokenizer: tokens ? 'js-tiktoken@1.0.21/o200k_base' : null, separateBaseline: !!before, runs }, null, 2));
