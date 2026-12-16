// Replay one edit sequence against independent, writable copies of the same cut.
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { stageCut } from '../../docs/examples/tidelands/create-cut.mjs';
import { pngPixels } from '../../src/png-input.mjs';
import { hash, json, version } from '../../src/project.mjs';
import { measureArguments } from '../campaign.mjs';
import { sources, verifier } from './evidence.mjs';
import { accounting, edits, path, refusal, revise } from './script.mjs';

const protocol = '2026-07-28';
const cli = fileURLToPath(new URL('../../bin/riffglass.mjs', import.meta.url));

function picture(response, args, previous, output) {
  const images = response.content.filter(block => block.type === 'image');
  assert.equal(images.length, 1);
  assert.equal(images[0].mimeType, 'image/png');
  const bytes = Buffer.from(images[0].data, 'base64');
  const sha256 = hash(bytes);
  assert.equal(sha256, response.structuredContent.data.sha256);
  const pixels = pngPixels(bytes, args.width, args.height);
  assert.ok(pixels);
  const before = previous.get(args.frame);
  let changedPixels = null;
  if (before) {
    changedPixels = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (before.pixels.readUInt32LE(i) !== pixels.readUInt32LE(i)) changedPixels++;
    }
    assert.equal(changedPixels > 0, sha256 !== before.sha256);
  }
  writeFileSync(output, bytes);
  previous.set(args.frame, { pixels, sha256 });
  return { frame: args.frame, pngBytes: bytes.length, sha256, changedPixels };
}

async function replay(mode, home, base, inputs, measure, proof) {
  const root = join(home, mode);
  cpSync(base, root, { recursive: true });
  const reviews = join(home, mode + '-reviews');
  mkdirSync(reviews);
  const transcript = join(home, mode + '.jsonl');
  const log = row => appendFileSync(transcript, JSON.stringify(row) + '\n');
  const calls = [], previous = new Map();
  const evidence = proof.observe(root);
  const transport = new StdioClientTransport({ command: process.execPath, stderr: 'inherit', env: { TMPDIR: tmpdir() },
    args: [cli, 'mcp', '--project', root, '--authoring', '--allow-write'] });
  const client = new Client({ name: 'second-bell', version: '1' }, { versionNegotiation: { mode: { pin: protocol } } });
  async function call(group, tool, args) {
    const input = { name: 'riffglass_' + tool, arguments: args };
    const n = calls.length + 1;
    log({ n, group, input });
    const response = await client.callTool(input, { timeout: 240_000 });
    const output = response.structuredContent;
    log({ n, output, ...(!output && { content: response.content }) });
    assert.ok(output);
    const entry = { n, group, tool, request: measure(input), reply: measure(output) };
    calls.push(entry);
    if (tool === 'preview_frame' && output.ok) {
      const file = evidence.states.length + '-' + args.frame + '.png';
      Object.assign(entry, picture(response, args, previous, join(reviews, file)), { file });
    }
    return output;
  }
  function verifySource(expected) {
    assert.deepEqual(sources(root), { ...inputs, [path]: hash(expected) });
  }
  try {
    await client.connect(transport);
    assert.equal(client.getNegotiatedProtocolVersion(), protocol);
    const { tools, nextCursor } = await client.listTools();
    assert.equal(nextCursor, undefined);
    const catalog = tools.map(({ name, inputSchema: parameters, description }) =>
      ({ type: 'function', function: { name, parameters, description } }));
    log({ catalog });
    const initial = readFileSync(join(base, path), 'utf8');
    verifySource(initial);
    const result = await revise(mode, initial, call, verifySource, evidence.checkpoint);
    const states = result.states.map((state, i) => ({ ...state, ...evidence.states[i] }));
    return { mode, catalog: measure(catalog), states, declined: result.declined, conflict: result.conflict,
      ...accounting(calls), calls };
  } catch (error) {
    log({ error: error.stack });
    throw error;
  } finally {
    await client.close();
  }
}

const { positionals, values: { take, tokens } } = parseArgs({ allowPositionals: true,
  options: { take: { type: 'string' }, tokens: { type: 'string' } } });
if (positionals.length !== 1) throw new Error('Pass a new directory and optionally --take PATH and --tokens DIR.');
const home = resolve(positionals[0]);
const base = join(home, 'base');
const measure = measureArguments(tokens);
mkdirSync(home);
stageCut(base, { take });
const inputs = sources(base);
const proof = verifier(base);
const files = ['README.md', 'run.mjs', 'script.mjs', 'evidence.mjs',
  '../../docs/examples/tidelands/create-cut.mjs', '../../docs/examples/tidelands/second-bell.rg'];
const scripts = Object.fromEntries(files.map(file => [file, hash(readFileSync(new URL(file, import.meta.url)))]));
const environment = { node: process.version, platform: process.platform, arch: process.arch, zlib: process.versions.zlib,
  riffglass: version, protocol, tokenizer: tokens ? 'js-tiktoken@1.0.21/o200k_base' : null };
const runs = [];
for (const mode of ['english', 'file']) {
  const result = await replay(mode, home, base, inputs, measure, proof);
  writeFileSync(join(home, mode + '.json'), json(result));
  runs.push(result);
}
const [english, file] = runs;
assert.deepEqual(english.catalog, file.catalog);
assert.deepEqual(english.states, file.states);
const output = join(home, 'report.json');
writeFileSync(output, json({ environment, scripts, inputs, edits, refusal, unchanged: proof.constants(), runs }));
console.log(output);
