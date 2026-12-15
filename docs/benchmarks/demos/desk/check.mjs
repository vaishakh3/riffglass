import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import validator from 'gltf-validator';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { composeModel, openProject } from 'riffglass';

const [path, tokenizer] = process.argv.slice(2);
if (!path) throw Error('Supply a project generated from desk.json, then optionally a tokenizer directory.');
const spec = JSON.parse(readFileSync(new URL('../../../examples/desk.json', import.meta.url)));
const plan = JSON.stringify(spec), source = composeModel(spec);
const expected = JSON.parse(readFileSync(new URL('verification.json', import.meta.url)));
assert.equal(readFileSync(join(path, 'main.rg'), 'utf8').replaceAll('\r\n', '\n'), source);
const result = { planBytes: Buffer.byteLength(plan), sourceBytes: Buffer.byteLength(source), files: [] };
if (tokenizer) {
  const require = createRequire(resolve(tokenizer, 'package.json'));
  const encoding = require('js-tiktoken').getEncoding(expected.tokens.encoding);
  result.tokens = { minifiedPlan: encoding.encode(plan).length, source: encoding.encode(source).length };
  for (const [key, count] of Object.entries(result.tokens)) assert.equal(count, expected.tokens[key]);
}

const project = openProject(path);
const keys = new Set(project.mesh('Model').groups.map(group => group.part));
assert.equal(keys.size, expected.mesh.parts);
for (const editable of [false, true]) {
  const bytes = project.modelGlb('Model', { editable });
  const { issues } = await validator.validateBytes(bytes);
  assert.equal(issues.messages.length, 0, JSON.stringify(issues.messages));
  const { scene, animations } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  const nodes = new Set(), groups = new Set();
  let triangles = 0;
  scene.traverse(obj => {
    if (obj.isMesh) triangles += obj.geometry.index.count / 3;
    const { riffglassPart, riffglassNamespace } = obj.userData;
    if (riffglassPart) {
      assert.ok(!nodes.has(riffglassPart));
      nodes.add(riffglassPart);
    }
    if (riffglassNamespace) groups.add(riffglassNamespace);
  });
  assert.equal(triangles, expected.mesh.triangles);
  assert.deepEqual(animations.map(clip => clip.name), ['open']);
  if (editable) {
    assert.deepEqual(nodes, keys);
    assert.equal(groups.size, 18);
  }
  result.files.push({ editable, bytes: bytes.length, triangles, parts: nodes.size, groups: groups.size,
    clips: animations.map(c => c.name), messages: issues.messages.length });
}
console.log(JSON.stringify(result, null, 2));
