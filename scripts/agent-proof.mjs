#!/usr/bin/env node
// Fresh-agent proof. A language model that has never seen Riffglass is given an empty directory and only what an MCP
// host gives it: the server's instructions, its tools, and its resources. It is asked to make a model and a film.
// This script then checks the result itself, with the CLI, and writes the whole exchange to a JSON report.
//
//   OPENAI_API_KEY=... node scripts/agent-proof.mjs [--model gpt-5.5] [--out report.json] [--steps 40]
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const option = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? fallback : process.argv[at + 1];
};
const model = option('model', 'gpt-5.5');
const limit = Number(option('steps', '40'));
const out = option('out');
const key = process.env.OPENAI_API_KEY;
if (!key) {
  console.error('Set OPENAI_API_KEY.');
  process.exit(2);
}

export const task = `You are connected to a "riffglass" MCP server whose project directory is empty. You have not used Riffglass before; learn it from the server.

Deliver all of this:
1. Create a project from the "stage" template.
2. Add a new 3D model exported under the name Beacon to "models/beacon.glb". It must be built from at least three primitives, be between 1 m and 4 m tall, and use at least two different colors.
3. Add a new film exported under the name BeaconFilm to "films/beacon.mp4". It must be exactly 2 seconds long at 30 frames per second, show the beacon model in a 3D scene, and the beacon must visibly turn during the film.
4. Leave every output the template already had working.
5. Run a build of Beacon so that models/beacon.glb exists.

When everything is delivered, reply with the single word DONE and no tool call.`;

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const directory = mkdtempSync(join(tmpdir(), 'riffglass-agent-proof-'));
const transport = new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp', '--project', directory, '--allow-write', '--allow-jobs'], stderr: 'pipe' });
const client = new Client({ name: 'riffglass-agent-proof', version: '1.0.0' });
await client.connect(transport);

const listed = (await client.listTools()).tools;
const resources = (await client.listResources()).resources;
// A model with only function calling cannot read MCP resources itself, so the host's "read a resource" ability is one function.
const tools = [
  ...listed.map(tool => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.inputSchema } })),
  { type: 'function', function: { name: 'host_read_resource', description: 'Read one MCP resource of the riffglass server by URI. Long text is paged: pass offset to continue.',
    parameters: { type: 'object', properties: { uri: { type: 'string' }, offset: { type: 'integer', minimum: 0 } }, required: ['uri'], additionalProperties: false } } },
];
const system = `MCP server instructions: ${client.getInstructions() ?? '(none)'}\n\nMCP resources:\n${resources.map(resource => `- ${resource.uri}: ${resource.description}`).join('\n')}`;
const messages = [{ role: 'system', content: system }, { role: 'user', content: task }];
const calls = [];
const usage = { prompt_tokens: 0, completion_tokens: 0 };
const page = 24_000;
const clip = (text, offset = 0) => text.length - offset > page
  ? `${text.slice(offset, offset + page)}\n[${text.length - offset - page} more characters; continue with offset ${offset + page}]` : text.slice(offset);

async function run(name, args) {
  if (name === 'host_read_resource') {
    const { contents } = await client.readResource({ uri: args.uri });
    return { failed: false, text: clip(contents.map(content => content.text ?? `[${content.mimeType} binary]`).join('\n'), args.offset ?? 0) };
  }
  const response = await client.callTool({ name, arguments: args });
  const text = response.content.filter(content => content.type === 'text').map(content => content.text).join('\n');
  const pictures = response.content.filter(content => content.type === 'image').length;
  return { failed: Boolean(response.isError), text: clip(text) + (pictures ? `\n[${pictures} image block(s) not shown to this model]` : '') };
}

let finished = false;
let steps = 0;
const started = Date.now();
while (steps < limit && !finished) {
  steps++;
  let response;
  for (let attempt = 0; attempt < 6; attempt++) {
    response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages, tools }),
    });
    if (response.status !== 429) break;
    await new Promise(resolve => setTimeout(resolve, 5000 * (attempt + 1)));
  }
  if (!response.ok) throw new Error(`Model request failed: ${response.status} ${(await response.text()).slice(0, 500)}`);
  const body = await response.json();
  usage.prompt_tokens += body.usage?.prompt_tokens ?? 0;
  usage.completion_tokens += body.usage?.completion_tokens ?? 0;
  const message = body.choices[0].message;
  messages.push(message);
  if (!message.tool_calls?.length) {
    finished = true;
    break;
  }
  for (const call of message.tool_calls) {
    let result;
    let args;
    try {
      args = JSON.parse(call.function.arguments || '{}');
      result = await run(call.function.name, args);
    } catch (error) {
      result = { failed: true, text: `Host error: ${error.message}` };
    }
    const code = result.failed ? /"code":"(RG\d+)"/.exec(result.text)?.[1] ?? 'host' : undefined;
    calls.push({ step: steps, tool: call.function.name, ...(code && { failed: code, message: result.text.slice(0, 300) }) });
    console.error(`${String(steps).padStart(2)} ${call.function.name}${code ? ` -> ${code}` : ''}`);
    messages.push({ role: 'tool', tool_call_id: call.id, content: result.text });
  }
}
await client.close();

// Everything below is checked without the model, by the same project service the CLI uses.
const { projectService } = await import('../src/mcp/project-service.mjs');
const checks = [];
const check = (name, pass, detail) => checks.push({ name, pass: Boolean(pass), ...(detail !== undefined && { detail }) });
const attempt = read => {
  try {
    return read();
  } catch (error) {
    return { error: `${error.code ?? ''} ${error.message}`.trim() };
  }
};
check('the model said it was done within the step limit', finished && /\bDONE\b/.test(messages.at(-1).content ?? ''), messages.at(-1).content?.slice(0, 200));
const project = projectService(directory);
const described = attempt(() => project.describe());
check('the project compiles', !described.error, described.error);
const targets = described.targets ?? [];
const named = name => targets.find(target => target.name === name);
check('Beacon exports to models/beacon.glb', named('Beacon')?.path === 'models/beacon.glb', named('Beacon')?.path);
check('BeaconFilm exports to films/beacon.mp4', named('BeaconFilm')?.path === 'films/beacon.mp4', named('BeaconFilm')?.path);
const template = ['KineticSignal', 'DockingBay', 'DockReview', 'SignalBroadcast', 'SignalScope'];
const broken = template.filter(name => !named(name) || (name !== 'DockReview' && attempt(() => project.inspect(name)).error));
check('the template’s outputs still check (DockReview needs a take, so it is only required to be exported)', !broken.length, broken);
const beacon = attempt(() => project.inspect('Beacon')).asset;
const height = beacon && beacon.bounds[1][1] - beacon.bounds[1][0];
check('Beacon has at least three pieces', beacon?.pieces >= 3, beacon?.pieces);
check('Beacon is 1 m to 4 m tall', height >= 1 && height <= 4, height);
const film = attempt(() => project.inspect('BeaconFilm'));
check('BeaconFilm is 60 frames at 30 fps', film.frames === 60 && String(film.fps) === '30', film.error ?? { frames: film.frames, fps: film.fps });
const usesBeacon = film.declarations?.some(declaration => declaration.name !== 'BeaconFilm' && /beacon/i.test(declaration.name ?? '')) ?? false;
check('BeaconFilm reaches another declaration with beacon in its name', usesBeacon);
// The beacon turns if the picture changes: compare the first and the middle frame.
const pictures = [0, 30].map(frame => attempt(() => project.frame('BeaconFilm', frame, 320, 180)));
const moved = pictures.every(picture => picture.bytes) && !Buffer.from(pictures[0].bytes).equals(Buffer.from(pictures[1].bytes));
check('frames 0 and 30 of BeaconFilm differ', moved, pictures.find(picture => picture.error)?.error);
const built = join(directory, 'build/models/beacon.glb');
let materials;
if (existsSync(built)) {
  const bytes = readFileSync(built);
  if (bytes.subarray(0, 4).toString() === 'glTF') {
    const document = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString());
    materials = new Set((document.materials ?? []).map(material => JSON.stringify(material.pbrMetallicRoughness?.baseColorFactor)));
  }
}
check('the build left build/models/beacon.glb', materials !== undefined);
check('the built GLB has at least two colors', materials?.size >= 2, materials?.size);
const report = {
  model, date: new Date().toISOString(), toolchain: JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version,
  task, steps, seconds: Math.round((Date.now() - started) / 1000), usage,
  toolCalls: calls.length, failedCalls: calls.filter(call => call.failed).length,
  passed: checks.every(entry => entry.pass), checks, calls,
  source: existsSync(join(directory, 'main.rg')) ? readFileSync(join(directory, 'main.rg'), 'utf8') : null,
  beacon, film: { frames: film.frames, fps: film.fps, duration: film.duration },
};
if (out) writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ passed: report.passed, steps, toolCalls: report.toolCalls, failedCalls: report.failedCalls, checks, directory }, null, 2));
if (!process.argv.includes('--keep')) rmSync(directory, { recursive: true, force: true });
process.exit(report.passed ? 0 : 1);
