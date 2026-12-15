// Compare runnable, equivalent definitions, including a loop and a
// hand-expanded merge. The caller owns the source of the original part.
import assert from 'node:assert/strict';
import { core, hash } from '../../src/project.mjs';
import { compile, reachable } from '../../src/compiler.mjs';

function variations(kind) {
  const row = kind === 'row';
  assert.ok(row || kind === 'radial');
  const repeated = i => {
    const move = row ? `at((${i} - 3.5) * 0.25m, 0m, 0m)` : `at(0m, 0m, 1m).rotate(0deg, ${i} * 45deg, 0deg)`;
    return `Tab.${move}.namespaceParts("copy" + text(${i} + 1))`;
  };
  const expanded = Array.from({ length: 8 }, (_, i) => {
    const move = row ? `at(${(i - 3.5) * 0.25}m, 0m, 0m)` : `at(0m, 0m, 1m).rotate(0deg, ${i * 45}deg, 0deg)`;
    return `    Tab.${move}.namespaceParts("copy${i + 1}")`;
  });
  return {
    merge: `const Model = merge([\n${expanded.join(',\n')}\n])`,
    loop: `fn tabs() -> Mesh {
    var pieces: List<Mesh> = []
    for i in range(8) {
        pieces = pieces.append(${repeated('i')})
    }
    return merge(pieces)
}
const Model = tabs()`,
    copies: row ? 'const Model = Tab.row(8, 0.125m)' : 'const Model = Tab.radial(8, 1m)',
  };
}

function example(definition) {
  const source = `const Tab = box(0.125m, 0.0625m, 0.25m).namedPart("tab")
${definition}
export Model to "model.glb"
`;
  const program = compile('main.rg', () => source);
  const { id } = program.exports.get('Model');
  const mesh = core.createEvaluator([...reachable(program, id)]).evaluate(id);
  assert.equal(mesh.length, 8);
  assert.equal(new Set(mesh.map(p => p.key)).size, 8);
  return mesh;
}

export function compareDefinitions(measure) {
  const report = {};
  for (const kind of ['row', 'radial']) {
    const definitions = variations(kind);
    const original = example(definitions.merge);
    const rows = { mesh: hash(JSON.stringify(original)), triangles: core.triangleCount(original) };
    for (const [name, definition] of Object.entries(definitions)) {
      assert.deepEqual(example(definition), original);
      rows[name] = measure(definition);
    }
    report[kind] = rows;
  }
  return report;
}
