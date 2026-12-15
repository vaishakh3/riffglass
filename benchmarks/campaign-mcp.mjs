// Compare the same three requests through the real compact MCP server. The
// driver already knows the target and desired values, but has no source cache.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createCampaign } from '../docs/examples/solstice-campaign/create.mjs';
import { spliceSource } from '../src/mcp/source-edit.mjs';
import { hash, json } from '../src/project.mjs';
import { measureArguments, requests } from './campaign.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const target = 'Campaign';
const protocol = '2026-07-28';

async function replay(home, mode, measure) {
  const root = createCampaign(resolve(home, mode));
  const transport = new StdioClientTransport({ command: process.execPath,
    args: [cli, 'mcp', '--project', root, '--authoring', '--allow-write'], env: { TMPDIR: tmpdir() }, stderr: 'inherit' });
  const client = new Client({ name: 'campaign-benchmark', version: '1' }, { versionNegotiation: { mode: { pin: protocol } } });
  const calls = [], probes = [], revisions = [];
  async function call(tool, args, diagnostic) {
    const input = { name: 'riffglass_' + tool, arguments: args };
    const response = await client.callTool(input, { timeout: 240_000 });
    const output = response.structuredContent;
    assert.equal(output?.ok, !diagnostic, JSON.stringify(output?.diagnostics));
    const entry = { tool, request: measure(input), reply: measure(output) };
    if (diagnostic) {
      assert.equal(output.diagnostics[0].code, diagnostic);
      if (diagnostic === 'RG411') assert.equal(output.diagnostics[0].context.currentSha256, revisions.at(-1));
      probes.push({ ...entry, diagnostic, message: output.diagnostics[0].message });
    } else calls.push(entry);
    return output.data;
  }
  try {
    await client.connect(transport);
    const check = await call('check', { target });
    assert.equal(check.controls.length, 9);
    let fingerprint = check.fingerprint;
    const path = check.controls.find(c => c.id.endsWith('#perfume')).path;
    let expectedSha256 = check.revisions[path];
    const source = mode === 'file' && await call('source_read', { path });
    let first;
    for (const { key, value } of requests) {
      const control = check.controls.find(c => c.id === path + '#' + key);
      assert.ok(control && !control.readOnly);
      const typed = mode === 'control';
      let args = typed ? { target, id: control.id, value, expectedSha256, fingerprint }
        : { path, target, mode: 'replace', declaration: key, find: JSON.stringify(control.value), text: JSON.stringify(value), expectedSha256 };
      if (source) {
        const text = spliceSource(source, args);
        args = { path, target, mode: 'file', text, expectedSha256 };
      }
      first ??= args;
      const prefix = typed ? 'control' : 'patch';
      const preview = await call(prefix + '_preview', args);
      assert.equal(preview.applied, false);
      const applied = await call(prefix + '_apply', typed ? args : { ...args, previewFingerprint: preview.fingerprint });
      assert.equal(applied.applied, true);
      assert.equal(applied.fingerprint, preview.fingerprint);
      assert.equal(applied.sha256, preview.sha256);
      fingerprint = applied.fingerprint;
      expectedSha256 = applied.sha256;
      if (source) {
        source.sha256 = expectedSha256;
        source.text = args.text;
      }
      revisions.push(expectedSha256);
    }
    if (mode === 'control') {
      await call('control_apply', first, 'RG426');
      await call('control_apply', { ...first, fingerprint }, 'RG411');
      await call('control_apply', { ...first, fingerprint, expectedSha256, value: 7 }, 'RG429');
    }
    assert.equal(hash(readFileSync(resolve(root, path))), expectedSha256);
    const sum = side => Object.fromEntries(Object.keys(calls[0][side]).map(key => [
      key, calls.reduce((total, entry) => total + entry[side][key], 0),
    ]));
    return { mode, calls, request: sum('request'), reply: sum('reply'), revisions, ...(probes.length && { probes }) };
  } finally {
    await client.close();
  }
}

const { values: { tokens }, positionals } = parseArgs({ allowPositionals: true, options: { tokens: { type: 'string' } } });
if (positionals.length !== 1) throw new Error('Pass a new directory and optionally --tokens DIR.');
const home = resolve(positionals[0]);
const measure = measureArguments(tokens);
mkdirSync(home);
const runs = [];
for (const mode of ['control', 'replace', 'file']) {
  const result = await replay(home, mode, measure);
  if (runs.length) assert.deepEqual(result.revisions, runs[0].revisions);
  runs.push(result);
}
const output = resolve(home, 'mcp.json');
writeFileSync(output, json({ protocol, tokenizer: tokens ? 'js-tiktoken@1.0.21/o200k_base' : null, runs }));
console.log(output);
