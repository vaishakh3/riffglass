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

test('scripted authoring savings include schema replay, every result and the final answer context', () => {
  const load = suffix => JSON.parse(read('docs/release/agent-proof/finch' + suffix + '.json'));
  const original = load('');
  const [full, focused, verified] = ['-full-new', '-focused', '-verified'].map(load);
  const pictures = report => report.stdio.calls.filter(call => call.imageSha256).map(call => call.imageSha256);
  for (const report of [full, focused, verified]) {
    assert.equal(report.changes, '');
    assert.equal(report.revision, full.revision);
    assert.deepEqual(report.source, original.source);
    assert.deepEqual(pictures(report), pictures(original));
    assert.equal(report.artifacts.glb.sha256, original.artifacts.glb.sha256);
    assert.equal(report.artifacts.mp4.sha256, original.artifacts.mp4.sha256);
    assert.equal(report.artifacts.mp4.comparison.frameDigest, original.artifacts.mp4.comparison.frameDigest);
    const overhead = report.catalog.tools.tokens + report.catalog.instructions.tokens;
    let history = 0, total = 0;
    for (const call of report.stdio.calls) {
      if (call.polling) continue;
      total += overhead + history + call.argumentTokens;
      history += call.argumentTokens + call.resultTokens;
    }
    assert.equal(total + overhead + history, report.replay.tokens);
  }
  assert.ok(verified.processes.some(p => p.name === 'decode-video' && p.status === 0));
  assert.ok(verified.processes.some(p => p.name === 'decode-audio' && p.status === 0));
  assert.ok(focused.replay.tokens < full.replay.tokens * 0.2);
  assert.ok(verified.replay.tokens < original.replay.tokens * 0.2);
});

test('local pilot evidence accounts for every failed attempt, including repeated answers', async () => {
  const { pilotSummary } = await import('../benchmarks/authoring/summarize.mjs');
  const raw = JSON.parse(read('docs/release/agent-proof/pilot-1.json'));
  const { cases, modes: { direct, plan } } = pilotSummary(raw);
  assert.equal(cases, 18);
  assert.equal(direct.checkerCalls + plan.checkerCalls, 36);
  assert.equal(direct.identicalRetries, 9);
  assert.equal(plan.identicalRetries, 3);
  assert.equal(direct.tokens, 35604);
  assert.equal(plan.tokens, 14997);
  assert.equal(plan.first.evaluated, 6);
  assert.equal(plan.last.evaluated, 9);
  assert.equal(plan.last.motion, 8);
  assert.equal(plan.last.asset, 1);
  assert.equal(direct.last.passed + plan.last.passed, 0);
  raw.cases[0].attempts.pop();
  assert.throws(() => pilotSummary(raw));
  raw.cases.shift();
  assert.throws(() => pilotSummary(raw));
});
