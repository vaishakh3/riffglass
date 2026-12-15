import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { history } from '../benchmarks/agent-history.mjs';
import { compile, reachable } from '../src/compiler.mjs';
import { core, hash } from '../src/project.mjs';
import { describeAsset, framePng } from '../src/artifacts.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('archived fresh-agent totals include all attempts and failures', () => {
  const report = history();
  assert.equal(report.reports, 38);
  assert.deepEqual(report, JSON.parse(read('docs/release/agent-proof/baseline.json')));
});

test('the scripted agent fixture reproduces its reference pictures and prop motion', () => {
  const report = JSON.parse(read('docs/release/agent-proof/finch.json'));
  const addition = '\n' + read('benchmarks/authoring/finch.rg');
  assert.equal(hash(addition), report.source.sha256);
  const source = read('templates/stage/main.rg') + addition;
  const program = compile('main.rg', () => source);
  function evaluate(name) {
    const { id } = program.exports.get(name);
    return core.createEvaluator([...reachable(program, id)]).evaluate(id);
  }
  const { triangles, parts } = describeAsset(evaluate('Finch'));
  assert.equal(triangles, report.artifacts.glb.triangles);
  assert.equal(parts.length, report.artifacts.glb.parts);
  const { target, fps, frames, width, height } = report.settings;
  const film = core.timeline(evaluate(target));
  const images = report.stdio.calls.filter(c => c.imageSha256);
  const keys = [0, 15, 30, 45, 59];
  for (let frame = 0; frame < frames; frame++) {
    const scene = film.sample(core.frameTime(frame, core.fraction(BigInt(fps))));
    const object = scene.objects.find(o => o.id === 'fish');
    assert.ok(Math.abs((object.yaw - 6 * frame) % 360) < 1e-6);
    // PNG compression can differ across hosts. Compare bytes only on the reference runtime.
    if (process.version === report.versions.node && process.platform === report.host.os &&
        process.arch === report.host.arch && keys.includes(frame)) {
      assert.equal(hash(framePng(scene, width, height)), images[keys.indexOf(frame)].imageSha256);
    }
  }
});
