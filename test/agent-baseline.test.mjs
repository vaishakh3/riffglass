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

test('the reviewed float remains distinct from the failed model and the saved GLB and film match the report', () => {
  const root = new URL('../docs/release/agent-proof/', import.meta.url);
  const report = JSON.parse(readFileSync(new URL('float-review.json', root)));
  const bytes = name => readFileSync(new URL(name, root));
  assert.equal(report.before.distinctImages, 1);
  assert.deepEqual(report.before.unsampledKeys, ['product3']);
  assert.deepEqual(report.after.unsampledKeys, []);
  assert.equal(report.after.distinctImages, 5);
  assert.equal(report.after.draft.sha256, report.saved.sha256);
  assert.equal(report.result.source.sha256, report.saved.sha256);
  assert.equal(report.result.passed, true);
  assert.equal(report.calls.length, 8);
  assert.equal(report.after.sha256, hash(bytes('float-after.png')));
  assert.equal(report.result.glb.sha256, hash(bytes('float.glb')));
  assert.equal(report.result.mp4.sha256, hash(bytes('float.mp4')));
  assert.equal(report.calls.at(-1).request, Buffer.byteLength(JSON.stringify({ ...report.draft,
    target: 'Film', previewFingerprint: report.after.fingerprint })));
  assert.ok(report.calls.at(-1).request < report.fullFileRequestBytes / 2);
});

test('visibility audit includes all evaluated plans and distinguishes asset, motion and image evidence', () => {
  const file = read('docs/release/agent-proof/pilot-1.json');
  const data = JSON.parse(read('docs/release/agent-proof/pilot-1-visibility.json'));
  assert.equal(data.input, hash(file));
  const plans = JSON.parse(file).cases.filter(c => c.mode === 'plan');
  assert.equal(data.rows.length, plans.flatMap(c => c.attempts).length);
  assert.equal(data.sampled, plans.flatMap(c => c.attempts.flatMap(a => a.check.samples ?? [])).length);
  assert.deepEqual(data.totals.plan, { final: 9, inspected: 9, parts: 29, frontMisses: 2,
    sixViewMisses: 0, filmMisses: 1, staticImages: 1, framesFlagged: 0 });
  const buoy = data.rows.find(r => r.final && r.task === 'buoy' && r.seed === 83);
  assert.deepEqual(buoy.filmMisses, ['product3']);
  assert.deepEqual([buoy.subjectPoses, buoy.cameraStates, buoy.distinctImages], [5, 1, 1]);
  for (const [name, key] of [['float', 'modelSheet'], ['turn', 'filmSheet']]) {
    const png = readFileSync(new URL(`../docs/release/agent-proof/pilot-1-${name}.png`, import.meta.url));
    assert.equal(hash(png), buoy[key]);
  }
});

test('placement replay preserves all recovered trials, failures and visual checks', async () => {
  const { pilotSummary } = await import('../benchmarks/authoring/summarize.mjs');
  const file = read('docs/release/agent-proof/placement.json');
  const raw = JSON.parse(file);
  const { recovery, modes: { absolute, relative } } = pilotSummary(raw);
  assert.equal(recovery.completedBeforeInterruption, 15);
  assert.equal(absolute.failures.budget, 1);
  assert.deepEqual([absolute.tokens, relative.tokens], [23337, 23583]);
  assert.deepEqual([absolute.identicalRetries, relative.identicalRetries], [6, 5]);
  assert.deepEqual([absolute.calls, relative.calls], [17, 18]);
  for (const arm of [absolute, relative]) {
    for (const step of [arm.first, arm.last]) {
      assert.equal(step.asset, 0);
      assert.equal(step.passed, 0);
    }
  }
  assert.deepEqual([absolute.first.motion, absolute.last.motion, relative.first.motion, relative.last.motion], [5, 4, 6, 5]);

  const visible = JSON.parse(read('docs/release/agent-proof/placement-visibility.json'));
  assert.equal(visible.input, hash(file));
  assert.equal(visible.sampled, 150);
  assert.equal(visible.rows.length, absolute.calls + relative.calls);
  assert.deepEqual(visible.totals.absolute, { final: 9, inspected: 8, parts: 131, frontMisses: 109,
    sixViewMisses: 17, filmMisses: 26, staticImages: 0, framesFlagged: 0 });
  assert.deepEqual(visible.totals.relative, { final: 9, inspected: 7, parts: 63, frontMisses: 14,
    sixViewMisses: 9, filmMisses: 10, staticImages: 2, framesFlagged: 0 });
  for (const [name, id] of [['float', 2], ['bench', 22], ['signal', 28]]) {
    const png = readFileSync(new URL(`../docs/release/agent-proof/placement-${name}.png`, import.meta.url));
    const row = visible.rows.find(row => row.id === id);
    assert.equal(row.final, true);
    assert.equal(hash(png), row.modelSheet);
  }
  raw.cases[0].attempts[0].text = 'substituted response';
  assert.throws(() => pilotSummary(raw), /interrupted trial/);
});
