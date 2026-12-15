// Tests only disposable projects and synthetic requests. No transfer data.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { baselineSDK, compareTransfer, fixtures, inspectProject, readTransfer,
  scoreTransfer, verifyTransfer, writeTransfer } from '../benchmarks/authoring/transfer.mjs';
import { openProject } from '../src/api.mjs';
import { hash, json } from '../src/project.mjs';

const scenes = fixtures(), options = { baseline: openProject, candidate: openProject };
const campaign = inspectProject('Campaign', scenes.Campaign);
const workshop = inspectProject('Workshop', scenes.Workshop);
const edit = (target, request, name, value) => ({ target, request, expect: name ? {name, value} : null });
const sample = rows => rows.map((r,i) => ({...r, id: 'sample-' + i, category: 'synthetic'}));
const cases = sample([
  edit('Campaign', 'Set bottle color to plum', 'enamel', '#52213C'),
  edit('Workshop', 'Set pencil set to 81', 'seed', 81),
  edit('Campaign', 'Set running time to 4200ms', 'runtime', 4.2),
  edit('Workshop', 'Set cup glaze to #1567aC', 'glaze', '#1567AC'),
  edit('Campaign', 'Set perfume to “LUCENT”', 'perfume', 'LUCENT'),
  edit('Workshop', 'Set fine curves to false', 'fine', false),
  edit('Campaign', 'Set silhouette to hourglass', 'profile', 3),
  edit('Workshop', 'Set open top drawer to 0.24', 'opening', 0.24),
  edit('Campaign', 'Set bottle color to lagoon, keep Flacon unchanged'),
  edit('Workshop', 'Set pencil set to 1001'),
]);
function synthetic(project, name, value, after = JSON.stringify(value)) {
  const { target, path, source } = project, id = path + '#' + name;
  const { control, type } = project.program.declarations.get(id);
  const { line, column, length } = control.location;
  const offset = source.split('\n').slice(0,line-1).join('\n').length + (line === 1 ? 0 : 1) + column - 1;
  return { status:'proposed', target, name, id, path, type, value, offset, before:source.slice(offset,offset+length), after,
    expectedSha256: hash(source), affectedTargets:[...project.targets[id]].reverse() };
}

test('only the registered file is accepted and an untrusted baseline fails before import', async t => {
  assert.throws(() => readTransfer(Buffer.from('not JSON')), /preregistered/);
  assert.throws(() => readTransfer(Buffer.from(JSON.stringify(cases))), /preregistered/);
  const dir = mkdtempSync(join(tmpdir(),'transfer-fake-'));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const file = join(dir,'src/api.mjs');
  mkdirSync(join(dir,'src'));
  writeFileSync(file, 'throw Error("unexpected import");');
  writeFileSync(join(dir,'package.json'), '{}');
  await assert.rejects(baselineSDK(dir), /exact frozen/);
});

test('the authentic two-project graphs, literals, preservation and isolated SDKs use the same bytes', () => {
  assert.deepEqual(campaign.targets['brief.rg#perfume'], ['Campaign','Flacon']);
  assert.deepEqual(campaign.targets['brief.rg#runtime'], ['Campaign']);
  assert.deepEqual(workshop.targets['main.rg#fine'], ['Book','Cabinet','Cup','Lamp','Workshop']);
  assert.deepEqual(workshop.targets['main.rg#opening'], ['Workshop']);
  assert.equal(Object.keys(campaign.values).length,9);
  assert.equal(Object.keys(workshop.values).length,7);
  assert.ok(!scenes.Campaign.files.has('variants.json'));
  const count = [], seen = [];
  const sdk = directory => {
    const project = openProject(directory);
    count.push(project.name);
    return { proposeControl(...args) {
      assert.equal(count.length,4,'Both SDKs must finish loading before any observation');
      assert.equal(existsSync(directory),false);
      seen.push(args);
      return project.proposeControl(...args);
    } };
  };
  const report = compareTransfer(cases,scenes,{baseline:sdk,candidate:sdk});
  assert.deepEqual(count,['Les Heures','Workshop','Les Heures','Workshop']);
  assert.deepEqual(seen,[...cases,...cases].map(c => [c.target,c.request]));
  for (const { summary, rows } of report.arms) {
    assert.deepEqual(rows.map(r => r.strict),cases.map(() => true));
    assert.equal(summary.combined.strictChanges,8);
    assert.equal(summary.combined.correctRefusals,2);
    assert.equal(summary.combined.totalNs,rows.reduce((n,r) => n+r.elapsedNs,0));
    assert.equal(summary.Campaign.firstNs,rows[0].elapsedNs);
    assert.equal(summary.Workshop.firstNs,rows[1].elapsedNs);
    assert.equal(summary.Workshop.calls,5);
    assert.equal(summary.Campaign.calls,5);
    assert.equal(summary.combined.totalNs,summary.Campaign.totalNs+summary.Workshop.totalNs);
  }
  assert.deepEqual(compareTransfer(cases,scenes,null,report),report);
});

test('an agreed value cannot conceal a forged literal span, target, type or revision', () => {
  for (const [project,name,value] of [[campaign,'enamel','#0055aa'],[workshop,'seed',66]]) {
    const p = synthetic(project,name,value), expected = {name,value};
    assert.equal(scoreTransfer(project,expected,p).strict,true);
    for (const swap of [
      { target:'Ghost' }, { path:'other.rg' }, { type:'Angle' }, { id:'other.rg#'+name },
      { expectedSha256:'0'.repeat(64) }, { before:'?' }, { offset:p.offset+1 },
      { affectedTargets:[project.target] }, { affectedTargets:[...p.affectedTargets, project.target] },
      { after:undefined }, { after:p.after+' ' }, { after:p.after+' // note\n' },
      { after:p.after+', description = "not a literal"' }, { after:name === 'seed' ? '1001' : '"#abcdef"' },
    ]) {
      const x = scoreTransfer(project,expected,{...p,...swap});
      assert.ok(x.literal && !x.strict && x.checks.errors.length,JSON.stringify(swap));
    }
  }
  const p = synthetic(campaign,'runtime',4.25,'4.25s');
  for (const [value,ok] of [[4.2500000005,true],[4.250000002,false],['4.25',false]])
    assert.equal(scoreTransfer(campaign,{name:'runtime',value},p).strict,ok);
  const title = synthetic(campaign,'perfume','SOLIS');
  assert.equal(scoreTransfer(campaign,{name:'perfume',value:'Solis'},title).literal,false);
  const b = synthetic(workshop,'fine',false);
  assert.equal(scoreTransfer(workshop,{name:'fine',value:0},b).literal,false);
  assert.deepEqual(scoreTransfer(workshop,null,b).checks.collateral,['main.rg#fine']);
  const wrong = scoreTransfer(workshop,{name:'opening',value:0.5},b);
  assert.ok(!wrong.strict && !wrong.literal);
  assert.deepEqual(wrong.checks.unrequestedTargets,['Book','Cabinet','Cup','Lamp']);
  assert.equal(scoreTransfer(workshop,null,{status:'declined',target:'Campaign',reason:'x',candidates:[]}).strict,false);
  const changed = new Map(scenes.Workshop.files);
  changed.set('main.rg',changed.get('main.rg').replace('CedarPencil()', 'CedarPencil().paint(glaze)'));
  assert.throws(() => inspectProject('Workshop',{...scenes.Workshop,files:changed}),/reachability/);
});

test('failures stay paired in their original positions, verification cannot invoke the SDK or trust edited judgments', () => {
  const calls = [];
  const simulate = arm => () => ({proposeControl(target,request) {
    calls.push([arm,target,request]);
    const i = cases.findIndex(c => c.request === request);
    if (i === 0 && arm === 'baseline') return synthetic(campaign,'enamel','#52213c');
    if (i === 1 && arm === 'candidate') return synthetic(workshop,'seed',81);
    if (i === 2) throw Error('simulated');
    if (i === 3) return;
    if (i === 8 && arm === 'baseline') return synthetic(campaign,'pearl',true);
    if (i === 9 && arm === 'candidate') return synthetic(workshop,'grouped',true);
    return {status:'declined',target,candidates:[],reason:'synthetic'};
  }});
  const result = compareTransfer(cases,scenes,{baseline:simulate('baseline'),candidate:simulate('candidate')});
  assert.equal(calls.length,2*cases.length);
  assert.equal(result.arms[0].summary.combined.errors,2);
  assert.equal(result.arms[1].summary.combined.unsolicited,1);
  assert.equal(result.arms[1].summary.combined.extraControls,1);
  assert.deepEqual(result.paired.combined.changes.gains,['sample-1']);
  assert.deepEqual(result.paired.combined.changes.losses,['sample-0']);
  assert.deepEqual(result.paired.combined.refusals.gains,['sample-8']);
  assert.deepEqual(result.paired.combined.refusals.losses,['sample-9']);
  const replay = saved => compareTransfer(cases,scenes,null,saved);
  assert.deepEqual(replay(result),result);
  assert.equal(calls.length,2*cases.length);
  for (const change of [r => r.arms[0].rows.pop(),r => {r.arms[0].summary.combined.strict=999;},
    r => {r.arms[0].rows[2].strict=true;},r => {r.arms[1].rows[0].elapsedNs=-1;},
    r => {r.arms[1].rows[0].response=undefined;},r => {r.paired.combined.strict.net=99;},
    r => { r.sources.Workshop.targets['main.rg#fine'].pop(); }]) {
    const altered = structuredClone(result);
    change(altered);
    for (const arm of altered.arms) arm.rowsSha256=hash(json(arm.rows));
    assert.throws(() => replay(altered));
  }
});

test('an exclusive durable journal protects observed and interrupted attempts from replacement', t => {
  const dir = mkdtempSync(join(tmpdir(),'transfer-output-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const out = join(dir,'result.json'), fail = join(dir,'interrupted.json');
  const sampleCases = cases.slice(0,2);
  const make = append => compareTransfer(sampleCases,scenes,options,undefined,append);
  const report = writeTransfer(out,make);
  assert.deepEqual(JSON.parse(readFileSync(out)),report);
  const lines = readFileSync(out+'.attempts.jsonl','utf8');
  assert.equal(hash(lines),report.journalSha256);
  assert.deepEqual(lines.trim().split('\n').map(s => JSON.parse(s).event), Array(4).fill(['reserved','observed']).flat());
  assert.throws(() => writeTransfer(out,make), /new transfer/);
  assert.throws(() => writeTransfer(fail,append => { append('reserved\n'); throw Error('crash'); }), /crash/);
  assert.equal(existsSync(fail),false);
  assert.throws(() => writeTransfer(fail,make), /EEXIST/);
  assert.equal(readFileSync(fail+'.attempts.jsonl','utf8'),'reserved\n');
  assert.throws(() => verifyTransfer(sampleCases,{ ...report, host: {} },scenes), /report changed/);
  assert.equal(readFileSync(out,'utf8'),json(report));
});
