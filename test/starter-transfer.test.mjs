// Disposable templates and invented cases only. No transfer key is needed.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { compareTransfer, fixtures, inspectProject, readTransfer, scoreTransfer } from '../benchmarks/authoring/transfer.mjs';
import { openProject } from '../src/api.mjs';
import { hash, json } from '../src/project.mjs';

const options = { starters: true };
const scenes = fixtures(options);
const cases = [
  ['CreekCrossing', 'Set Creek span to 750 cm', 'creekSpan', 7.5],
  ['CreekCrossing', 'Set Deck finish to #6872be', 'deckFinish', '#6872BE'],
  ['OrbitStudy', 'Set Wide caption to “Red Alert”', 'wideCaption', 'Red Alert'],
  ['OrbitStudy', 'Set Station base color to #2788ec', 'accentColor', '#2788EC'],
  ['SignalScope', 'Set Orthographic height to 4100mm', 'nearHeight', 4.1],
  ['SignalScope', 'Set Scope title width to 0.42', 'scopeTitleWidth', 0.42],
  ['SignalScope', 'Set Scope width to 0.46', 'scopeWidth', 0.46],
  ['SignalScope', 'Set Scope top to 0.7'],
  ['CreekCrossing', 'Set Deck finish to #123456, keep CanalCrossing unchanged'],
  ['OrbitStudy', 'Set Wide caption to unquoted text'],
].map(([target,request,name,value], index) => ({
  id: 'synthetic-' + index, target, request, category: 'ignored', expect: name ? { name, value } : null,
}));

test('starter transfer checks every reachable control, including those outside the selected export', () => {
  assert.throws(() => readTransfer(Buffer.from(json(cases)), options), /preregistered/);
  const selected = { CreekCrossing: 4, OrbitStudy: 6, SignalScope: 6 };
  assert.deepEqual(Object.keys(scenes), Object.keys(selected));
  for (const [name, scene] of Object.entries(scenes)) {
    assert.deepEqual([...scene.files.keys()].sort(), ['main.rg','riffglass.json','riffglass.lock.json']);
    const { targets } = inspectProject(name, scene);
    assert.equal(Object.values(targets).filter(names => names.includes(name)).length, selected[name]);
  }
  const creek = inspectProject('CreekCrossing', scenes.CreekCrossing);
  assert.deepEqual(creek.targets['main.rg#canalSpan'], ['CanalCrossing']);
  assert.deepEqual(creek.targets['main.rg#deckFinish'], ['CanalCrossing','CreekCrossing']);
  assert.deepEqual(scoreTransfer(creek, null, {status:'proposed', name:'canalSpan'}).checks.errors, ['unreachable']);
  const stage = inspectProject('SignalScope', scenes.SignalScope);
  assert.deepEqual(stage.targets['main.rg#nearHeight'], ['KineticSignal','SignalBroadcast','SignalScope']);
  const changed = new Map(scenes.CreekCrossing.files);
  changed.set('main.rg', creek.source.replace('Bridge(canalSpan,', 'Bridge(creekSpan,'));
  assert.throws(() => inspectProject('CreekCrossing', { ...scenes.CreekCrossing, files: changed }), /reachability/);
});

test('starter transfers pair strict results by expected type and replay every attempt without an SDK', () => {
  let loaded = 0, calls = 0;
  const sdk = arm => dir => {
    assert.deepEqual(readdirSync(dir).sort(), ['main.rg','riffglass.json','riffglass.lock.json']);
    const project = openProject(dir);
    loaded++;
    return { proposeControl(target, request) {
      calls++;
      assert.equal(loaded, 6);
      assert.equal(existsSync(dir), false);
      const reply = project.proposeControl(target,request);
      if (arm === 0 && reply.name === 'nearHeight') return {...reply,affectedTargets:[target]};
      if (arm === 1 && reply.name === 'wideCaption') throw Error('invented failure');
      if (arm === 1 && request === cases[7].request) return project.proposeControl(target, cases[6].request);
      return reply;
    } };
  };
  const lines = [];
  const report = compareTransfer(cases, scenes, {baseline:sdk(0),candidate:sdk(1)}, null, line => lines.push(line), options);
  assert.equal(calls, 2 * cases.length);
  assert.equal(lines.length, 4 * cases.length);
  assert.equal(hash(lines.join('')), report.journalSha256);
  const [a,b] = report.arms;
  assert.equal(a.summary.combined.strictChanges, 6);
  assert.equal(b.summary.combined.strictChanges, 6);
  assert.equal(b.summary.combined.errors, 1);
  assert.equal(b.summary.combined.unsolicited, 1);
  assert.equal(b.summary.combined.extraControls, 1);
  assert.equal(report.goal.noCollateral, false);
  assert.deepEqual(a.rows[4].checks.errors, ['reported targets']);
  assert.deepEqual(report.paired.byType, {
    length: {n:2,baseline:1,candidate:2,gains:1,losses:0,unsafe:0},
    color: {n:2,baseline:2,candidate:2,gains:0,losses:0,unsafe:0},
    text: {n:1,baseline:1,candidate:0,gains:0,losses:1,unsafe:0},
    number: {n:2,baseline:2,candidate:2,gains:0,losses:0,unsafe:0},
    refusal: {n:3,baseline:3,candidate:2,gains:0,losses:1,unsafe:1},
  });
  const replay = saved => compareTransfer(cases, scenes, null, saved, undefined, options);
  assert.deepEqual(replay(report), report);
  assert.equal(calls, 2 * cases.length);
  report.paired.byType.text.losses = 0;
  assert.throws(() => replay(report), /paired/);
});
