import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { validateBytes } from 'gltf-validator';
import { encodeGlb, meshBuffers } from '../src/artifacts.mjs';
import { ingestFont } from '../src/font-import.mjs';
import { lettering } from '../src/lettering.mjs';
import { loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

function workspace(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-letters-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'stage');
  return {
    root, plan(text, declarations = '') {
      writeFileSync(join(root, 'main.rg'), `${declarations}
input stamp: Mesh = ${text}
asset Stamp() -> Mesh { return stamp.paint("#e3af54").material(0.8, 0.31) }
export Stamp to "stamp.glb"
`);
      const project = loadProject(root);
      return project.plan(project.target('Stamp'));
    },
  };
}

test('Latin counters, ligatures, accents, Arabic joins and Indic conjuncts produce closed outward faces', () => {
  for (const word of ['A B 8 O', 'ffi', 'Ångström', 'سلام', 'नमस्ते', 'Ciné']) {
    const shapes = lettering(word, 0.5, 0.02, 0, 5, []);
    let low = Infinity, high = -Infinity;
    for (const { polygons } of shapes) {
      const edges = new Set();
      let front = 0, back = 0;
      for (const face of polygons) {
        for (const [i, a] of face.entries()) {
          const b = face.at(i - 1);
          low = Math.min(low, a[1]);
          high = Math.max(high, a[1]);
          assert.equal(Math.abs(a[2]), 0.01);
          assert.notDeepEqual(a, b);
          const key = a + '/' + b;
          if (!edges.delete(b + '/' + a)) {
            assert.ok(!edges.has(key), word + ' double edge ' + key);
            edges.add(key);
          }
        }
        if (face.length === 3) {
          const [a, b, c] = face;
          const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
          assert.ok(cross * a[2] > 0, word + ' winding');
          if (a[2] > 0) front += cross;
          else back -= cross;
        }
      }
      assert.ok(front > 0 && Math.abs(front - back) < 1e-9);
      assert.equal(edges.size, 0, word + ' has open edges');
    }
    assert.ok(Math.abs(low + 0.25) < 1e-6 && Math.abs(high - 0.25) < 1e-6);
  }
  const word = text => lettering(text, 1, 0.05, 0, 4, []);
  assert.deepEqual(word('Café'), word('Cafe\u0301'));
  assert.ok(word('नमस्ते').length < 4);
});

test('typed height, tracking, a pinned face and baked mesh all survive glTF export', async t => {
  const { plan, root } = workspace(t);
  copyFileSync(new URL('../src/fonts/NotoSans-Regular.ttf', import.meta.url), join(root, 'ink.ttf'));
  const face = ingestFont(root, 'ink.ttf');
  const name = 'textMesh("BOW", 0.3m, 0.01m, 0.04m';
  const project = plan(name + ', fonts = [brand])', `input brand: Font = fontFile("${face.output}")`);
  assert.equal(project.inputs[face.output], face.sha256);
  assert.equal(project.meshes.size, 1);
  const bounds = mesh => {
    const xs = mesh.flatMap(part => part.polygons.flatMap(face => face.map(p => p[0] + part.center[0])));
    return [Math.min(...xs), Math.max(...xs)];
  };
  const [left, right] = bounds(project.value);
  const [a, b] = bounds(plan('textMesh("BOW", 0.3m, 0.01m)').value);
  assert.ok(Math.abs(right + left) < 1e-6);
  assert.ok(Math.abs(right - left - (b - a) - 0.08) < 1e-6);
  const exported = encodeGlb(meshBuffers(project.value), 'Stamp');
  const report = await validateBytes(new Uint8Array(exported));
  assert.equal(report.issues.numErrors, 0);
  assert.equal(report.issues.numWarnings, 0);
  assert.deepEqual(encodeGlb(meshBuffers(plan(name + ')').value), 'Stamp'), exported);
});

test('fitWithin preserves short baked lettering and shrinks longer text against a sign face', t => {
  const { plan } = workspace(t);
  for (const word of ['I', 'NIGHT EXPRESS']) {
    const text = `textMesh("${word}", 0.22m, 0.02m)`;
    const raw = meshBuffers(plan(text).value);
    const fitted = plan('letters.fitWithin(1.2m, 0.24m).namedPart("ink").place(board, "front")', `
input letters: Mesh = ${text}
const board = box(1.3m, 0.3m, 0.04m)`);
    const mesh = meshBuffers(fitted.value);
    const width = raw.max[0] - raw.min[0];
    const scale = Math.min(1, 1.2 / width);
    assert.equal(scale === 1, word === 'I');
    assert.ok(mesh.groups.every(group => group.key === 'ink'));
    assert.ok(Math.abs(mesh.min[2] - 0.02) < 1e-6);
    for (let i = 0; i < 3; i++) {
      const expected = scale * (raw.max[i] - raw.min[i]);
      assert.ok(Math.abs(mesh.max[i] - mesh.min[i] - expected) < 1e-6);
    }
  }
});

test('invalid lettering, sizes, unsupported glyphs and unbaked calls produce diagnostics', t => {
  const { plan } = workspace(t);
  for (const [arguments_, code] of [['" ", 0.3m', 'RG438'], ['"A\\nB", 0.3m', 'RG438'],
    ['"🐙", 1m', 'RG438'], ['"A", 0m', 'RG302'], ['"A", 1m, 0m', 'RG302'],
    ['"A", 0.1m, tracking = 4m', 'RG302'], ['"A", 1m, steps = 0', 'RG302']]) {
    assert.throws(() => plan(`textMesh(${arguments_})`), { code });
  }
  assert.throws(() => plan('unbaked', 'const unbaked = textMesh("A", 1m)'), { code: 'RG208' });
});
