// Replay an existing answer. This hand-written correction has no pilot score.
// RIFFGLASS_RENDER_WORKERS=1 node benchmarks/authoring/contact-repair.mjs /tmp/bench-review
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { Box3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { composeModel, openProject } from 'riffglass';
import { hash, json, loadProject } from '../../src/project.mjs';
import { initializeProject } from '../../src/templates.mjs';
import { briefs, judge, stripFence, verifyModel } from './judge.mjs';

const out = resolve(process.argv[2]), root = join(out, 'working');
const path = 'main.rg', entry = join(root, path), target = 'Model';
const run = JSON.parse(readFileSync(new URL('../../docs/release/agent-proof/pilot-1.json', import.meta.url)));
const original = run.cases.find(c => c.task === 'stool' && c.mode === 'plan' && c.seed === 17).attempts.at(-1);
const source = composeModel(JSON.parse(stripFence(original.text)));
const expectedSha256 = hash(source);
assert.equal(expectedSha256, original.check.source.sha256);
mkdirSync(out);
mkdirSync(root);
initializeProject(root, 'asset');
writeFileSync(entry, source);

const edits = [
  { declaration: 'part_seat', find: 'box(0.2m, 0.4m, 0.05m).at(0m, 0.4m, 0m)',
    text: 'box(1.08m, 0.065m, 0.36m).at(0m, 0.4325m, 0m)' },
  { declaration: 'part_support_left', find: 'box(0.05m, 0.4m, 0.05m).at(-0.2m, 0.4m, 0m)',
    text: 'box(0.075m, 0.4m, 0.31m).place(part_seat, "below", alignX = -0.76)' },
  { declaration: 'part_support_right', find: 'box(0.05m, 0.4m, 0.05m).at(0.2m, 0.4m, 0m)',
    text: 'box(0.075m, 0.4m, 0.31m).place(part_seat, "below", alignX = 0.76)' },
];
const draft = { mode: 'replace', path, expectedSha256, ...edits[0], also: edits.slice(1) };
const client = new Client({ name: 'bench-contact-review', version: '1.0' });
const calls = [];
async function ask(tool, args, image) {
  const reply = await client.callTool({ name: 'riffglass_' + tool, arguments: args });
  assert.equal(reply.structuredContent.ok, true, reply.content[0].text);
  const { data } = reply.structuredContent;
  if (image) {
    const picture = reply.content.find(c => c.type === 'image');
    const bytes = Buffer.from(picture.data, 'base64');
    assert.equal(hash(bytes), data.sha256);
    writeFileSync(join(out, image + '.png'), bytes);
  }
  calls.push({ tool, image, requestBytes: Buffer.byteLength(JSON.stringify(args)), replyTextBytes: Buffer.byteLength(reply.content[0].text) });
  return data;
}

async function verify(image, report) {
  const p = openProject(root), measured = p.inspect(target, { contacts: true });
  assert.equal(report.sha256, hash(measured.png));
  assert.equal(report.fingerprint, measured.report.fingerprint);
  assert.deepEqual(report.contacts, measured.report.contacts);
  const bytes = p.modelGlb(target, { editable: true });
  writeFileSync(join(out, image + '.glb'), bytes);
  const project = loadProject(root);
  const glb = await verifyModel(bytes, project.plan(project.target(target)).value);
  assert.equal(glb.warnings, 0);
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  const parts = new Map();
  scene.traverse(node => {
    if (node.isMesh) parts.set(node.userData.riffglassPart, new Box3().setFromObject(node, true));
  });
  assert.deepEqual([...parts.keys()].sort(), report.parts.toSorted());
  // For these axis-aligned boxes the exact GLB clearance is the
  // Euclidean norm of the positive per-axis interval separations.
  assert.equal(report.contacts.checked, 3);
  const distances = report.contacts.shown.map(({ parts: [a, b], distance }) => {
    const u = parts.get(a), v = parts.get(b);
    const gap = Math.hypot(...['x', 'y', 'z'].map(k => Math.max(0, u.min[k] - v.max[k], v.min[k] - u.max[k])));
    assert.ok(Math.abs(distance - gap) < 1e-7);
    return { parts: [a, b], gap };
  });
  return { sheet: report.sha256, fingerprint: report.fingerprint, unsampled: report.unsampledParts,
    bounds: report.bounds, contacts: report.contacts, glb, distances };
}

try {
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [resolve(import.meta.dirname, '../../bin/riffglass.mjs'), 'mcp',
      '--project', root, '--authoring', '--allow-write'], stderr: 'pipe', env: { TMPDIR: tmpdir() },
  }));
  const prior = await ask('inspect', { target, contacts: true }, 'contact-before');
  assert.deepEqual(prior.contacts.surfaceGroups, [[0], [1], [2]]);
  for (const { declaration, find } of edits) {
    const row = await ask('source_read', { path, declaration });
    assert.equal(row.sha256, expectedSha256);
    assert.ok(row.text.includes(find));
  }
  const before = await verify('contact-before', prior);
  for (const side of ['left', 'right']) {
    const pair = ['seat', 'support_' + side];
    const focused = await ask('inspect', { target, views: ['low'], size: '128x128', contacts: pair });
    assert.deepEqual(focused.contacts.shown[0].parts, pair);
    assert.equal(focused.contacts.shown[0].distance, 0.075);
  }
  const next = await ask('inspect', { target, contacts: true, draft }, 'contact-after');
  assert.equal(readFileSync(entry, 'utf8'), source);
  assert.deepEqual(next.parts, prior.parts);
  assert.deepEqual(next.contacts.surfaceGroups, [[0, 1, 2]]);
  assert.equal(next.contacts.counts.touch, 2);
  for (const row of next.contacts.shown.filter(r => r.parts.includes('seat'))) {
    assert.deepEqual(row.touchAxes, ['y']);
    assert.equal(row.kind, 'touch');
  }
  const saved = await ask('patch_apply', { ...draft, target, previewFingerprint: next.fingerprint });
  assert.ok(saved.applied);
  const final = readFileSync(entry, 'utf8');
  assert.equal(hash(final), next.draft.sha256);
  assert.equal(final, edits.reduce((s, change) => s.replace(change.find, change.text), source));
  const after = await verify('contact-after', next);
  const result = await judge(join(out, 'delivery'), { task: 'stool', mode: 'direct', text: final });
  assert.ok(result.passed, JSON.stringify(result.errors));
  delete result.ms;
  const proof = { review: 'Manual correction excluded from pilot results', task: 'stool', seed: 17,
    brief: briefs.simple.find(t => t.id === 'stool').brief, parts: prior.parts, draft, calls, before, after, result };
  writeFileSync(join(out, 'contact-repair.json'), json(proof));
  console.log(JSON.stringify({ before: before.glb, after: after.glb, frames: result.mp4.frames,
    verified: result.passed, calls: calls.length }));
} finally {
  await client.close();
}
