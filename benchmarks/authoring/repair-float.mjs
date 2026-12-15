// A documented, manually chosen repair. No live model and no new pilot score.
// Run from a checkout after npm ci. Pass a fresh output directory.
// RIFFGLASS_RENDER_WORKERS=1 node benchmarks/authoring/repair-float.mjs /tmp/float
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { composeModel, openProject } from 'riffglass';
import { hash, json } from '../../src/project.mjs';
import { initializeProject } from '../../src/templates.mjs';
import { judge, stripFence } from './judge.mjs';

const run = JSON.parse(readFileSync(new URL('../../docs/release/agent-proof/pilot-1.json', import.meta.url)));
const original = run.cases.find(c => c.task === 'buoy' && c.mode === 'plan' && c.seed === 83).attempts.at(-1);
assert.equal(original.check.passed, false);
const source = composeModel(JSON.parse(stripFence(original.text)));
assert.equal(hash(source), original.check.source.sha256);

const out = resolve(process.argv[2]), root = join(out, 'working');
mkdirSync(out);
mkdirSync(root);
initializeProject(root, 'asset');
const path = 'main.rg', entry = join(root, path);
writeFileSync(entry, source);
const frames = [0, 12, 24, 36, 46];
const model = { target: 'Model' };
const film = { target: 'Film', frames, size: '320x180', subject: 'product', margin: 0.01 };
const expectedSha256 = hash(source);
const changes = [
  { declaration: 'part_product3', find: 'box(0.5m, 0.5m, 0.5m).at(0.25m, 0.5m, 0m)',
    text: 'box(0.4m, 0.225m, 0.27m).place(part_product, "right", -0.08m)' },
  { declaration: 'part_product1', find: '.at(0m, 0.555556m, 0m)', text: '.place(part_product, "above")' },
  { declaration: 'part_product2', find: '.at(0m, 0.777778m, 0m)', text: '.place(part_product1, "above", -0.09m)' },
];
const draft = { mode: 'replace', path, expectedSha256, ...changes[0], also: changes.slice(1) };
const client = new Client({ name: 'float-review', version: '1.0' });
const calls = [];
async function ask(tool, args, image) {
  const start = performance.now();
  const reply = await client.callTool({ name: 'riffglass_' + tool, arguments: args });
  assert.equal(reply.structuredContent.ok, true, reply.content[0].text);
  const { data } = reply.structuredContent;
  if (image) {
    const picture = reply.content.find(c => c.type === 'image');
    const bytes = Buffer.from(picture.data, 'base64');
    assert.equal(hash(bytes), data.sha256);
    writeFileSync(join(out, image + '.png'), bytes);
  }
  calls.push({ tool, image, ms: Math.round(performance.now() - start), request: Buffer.byteLength(JSON.stringify(args)), response: Buffer.byteLength(reply.content[0].text) });
  return data;
}
try {
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [resolve(import.meta.dirname, '../../bin/riffglass.mjs'), 'mcp',
      '--project', root, '--authoring', '--allow-write'], stderr: 'pipe', env: { TMPDIR: tmpdir() },
  }));
  const old = await ask('inspect', film, 'old-film');
  assert.deepEqual([old.distinctImages, old.subjectPoses, old.cameraStates], [1, 5, 1]);
  assert.deepEqual(old.unsampledKeys, ['product3']);
  const oldModel = await ask('inspect', model, 'old-model');
  for (const { declaration, find } of changes) {
    const row = await ask('source_read', { path, declaration });
    assert.equal(row.sha256, expectedSha256);
    assert.ok(row.text.includes(find));
  }
  const newer = await ask('inspect', { ...film, draft }, 'new-film');
  const newModel = await ask('inspect', { ...model, draft }, 'new-model');
  assert.equal(newer.draft.sha256, newModel.draft.sha256);
  assert.equal(readFileSync(entry, 'utf8'), source);
  assert.deepEqual(newModel.parts, oldModel.parts);
  assert.deepEqual(newer.unsampledKeys, []);
  assert.deepEqual([newer.distinctImages, newer.subjectPoses, newer.cameraStates, newer.flagged], [5, 5, 1, 0]);
  const request = { ...draft, target: film.target, previewFingerprint: newer.fingerprint };
  const saved = await ask('patch_apply', request);
  assert.ok(saved.applied);
  const final = readFileSync(entry, 'utf8');
  assert.equal(hash(final), newer.draft.sha256);
  assert.equal(final, changes.reduce((code, change) => code.replace(change.find, change.text), source));
  for (const [config, sheet] of [[model, newModel], [film, newer]]) {
    const reviewed = openProject(root).inspect(config.target,
      Object.fromEntries(Object.entries(config).filter(([k]) => k !== 'target')));
    assert.equal(reviewed.report.fingerprint, sheet.fingerprint);
    assert.equal(hash(reviewed.png), sheet.sha256);
  }
  const result = await judge(join(out, 'delivery'), { task: 'buoy', mode: 'direct', text: final });
  assert.ok(result.passed, JSON.stringify(result.errors));
  const proof = { review: 'Manual post-hoc edits, excluded from pilot counts', task: 'buoy', seed: 83, calls,
    draft, saved, fullFileRequestBytes: Buffer.byteLength(JSON.stringify({ mode: 'file', path, expectedSha256,
      text: final, target: film.target, previewFingerprint: newer.fingerprint })),
    before: old, after: newer, asset: newModel, result };
  writeFileSync(join(out, 'result.json'), json(proof));
  console.log(JSON.stringify({ passed: true, calls: calls.length, sha256: saved.sha256,
    request: calls.at(-1).request, full: proof.fullFileRequestBytes, ssim: result.mp4.meanSSIM }));
} finally {
  await client.close();
}
