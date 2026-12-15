import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject } from 'riffglass';
import { initializeProject } from '../src/templates.mjs';
import { bundle, installPackages } from '../src/packages.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { hash } from '../src/project.mjs';

const palette = [
  'pub const enamel: String = control("#005396", label = "Enamel", aliases = ["Body color"], choices = [choice("Indigo", "#4255a1")])',
  'pub const copies: Int = control(3, min = 1, max = 9, step = 1, choices = [choice("Pair", 2)])',
  'pub const delay: Time = control(300ms, min = 200ms, max = 1000ms, step = 10ms)',
  'pub const fast: Bool = control(false, choices = [choice("Hurry", true)])',
  'pub const title: String = control("A", label = "Name", choices = [choice("__proto__", "BLUE")])',
  'pub const amount: Float = control(0.22, min = 0, max = 1, step = 0.01)',
  '',
].join('\r\n');
const moduleText = part => 'const color: String = control("#445566", label = "Tint")\n' +
  'pub const ' + part + ' = box(0.1m, 0.2m, 0.3m).paint(color)\n';
const entry = [
  'use "palette.rg"', 'use "a.rg"', 'use "b.rg"',
  'const Paint = box(1m, 0.4m, 0.2m).paint(enamel).material(0, amount)',
  'const Board = merge([Paint, Left, Right]).row(copies, 1m)',
  'fn other() -> Mesh { if false { return Paint } return Right }',
  'const Other = other()',
  'fn rate() -> Fps { if fast { return 30fps } return 24fps }',
  'video Title { sequence [card(title, "B", delay)] }',
  'video Reel { sequence [card("Welcome", "B", 1s)] }',
  'export Board to "board.glb"', 'export Other to "other.glb"',
  'export Title to "title.mp4" at rate()', 'export Reel to "reel.mp4" at rate()', '',
].join('\n');

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'sheet-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const save = (file,text) => writeFileSync(join(root,file),text);
  save('palette.rg',palette);
  save('main.rg',entry);
  save('a.rg',moduleText('Left'));
  save('b.rg',moduleText('Right'));
  const disk = () => readdirSync(root).sort().map(file => [file,hash(readFileSync(join(root,file)))]);
  return { root, save, disk, project: openProject(root) };
}
const choose = (sheet,selection,preserveTargets = []) => ({ sheetRevision:sheet.sheetRevision,selection,preserveTargets });

test('compact rows preserve IDs, presets, authored units, dormant exports and settings', t => {
  const { project, root, disk } = setup(t), before = disk();
  const board = project.controlSheet('Board');
  assert.match(board.sheetRevision,/^[0-9a-f]{64}$/);
  assert.deepEqual(board.columns,['id','type','value','options?']);
  assert.deepEqual(board.rows.map(r => r[0]),project.controls('Board').map(c => c.id));
  assert.deepEqual(openProject(root).controlSheet('Board'),board);
  const row = id => board.rows.find(r => r[0] === id);
  assert.deepEqual(row('palette.rg#enamel'),['palette.rg#enamel','String','#005396',{
    label:'Enamel',format:'hex6',aliases:['Body color'],choices:[['Indigo','#4255a1']],also:['Other'],
  }]);
  assert.deepEqual(row('palette.rg#copies'),['palette.rg#copies','Int',3,{range:[1,9],step:1,choices:[['Pair',2]]}]);
  assert.deepEqual(row('a.rg#color').at(-1),{label:'Tint',format:'hex6'});
  assert.deepEqual(row('b.rg#color').at(-1).also,['Other']);
  assert.equal(project.proposeControl('Board',choose(board,['color','#aabbcc'])).status,'declined');
  assert.equal(project.proposeControl('Board',choose(board,['b.rg#color','#aabbcc'])).path,'b.rg');
  const film = project.controlSheet('Title');
  const options = id => film.rows.find(r => r[0] === 'palette.rg#'+id)[3];
  assert.deepEqual(options('delay'),{unit:'ms',range:[200,1000],step:10});
  assert.deepEqual(options('fast'),{choices:[['Hurry',true]],also:['Reel']});
  assert.deepEqual(options('title').choices,[['__proto__','BLUE']]);
  assert.equal(project.proposeControl('Title',choose(film,['palette.rg#fast',true],['Reel'])).status,'declined');
  assert.equal(project.proposeControl('Title',choose(film,['palette.rg#delay',450])).after,'450ms');
  assert.equal(project.proposeControl('Title',choose(film,['palette.rg#delay',0.45])).status,'declined');
  assert.equal(project.proposeControl('Board',choose(board,['palette.rg#amount',0.075])).after,'0.075');
  assert.equal(project.proposeControl('Title',choose(film,['palette.rg#title','Hurry'])).after,'"Hurry"');
  assert.deepEqual(disk(),before);
});

test('a typed choice and its English equivalent give the same reviewed patch and MCP revision', t => {
  const { project, root, disk } = setup(t), before = disk();
  const sheet = project.controlSheet('Board'), id='palette.rg#enamel';
  const typed = choose(sheet,[id,'#4255a1'],['Title']);
  const a = project.proposeControl('Board',typed);
  const b = project.proposeControl('Board','Set body color to Indigo');
  assert.equal(a.status,'proposed');
  assert.deepEqual(a,b);
  assert.deepEqual(project.proposeControl('Board', Object.freeze({
    sheetRevision:sheet.sheetRevision,selection:Object.freeze([id,'#4255a1']),
  })),a);
  assert.notEqual(a.revision,sheet.sheetRevision);
  assert.equal(a.before,'"#005396"');
  assert.equal(a.after,'"#4255a1"');
  assert.equal(a.expectedSha256,hash(palette));
  assert.equal(a.offset,palette.indexOf(a.before));
  assert.deepEqual(a.affectedTargets,['Board','Other']);
  const preview = projectService(root).previewDirection({target:'Board',request:typed}).details;
  assert.equal(preview.status,'proposed');
  assert.equal(preview.apply.revision,a.revision);
  assert.deepEqual(preview.affectedTargets,a.affectedTargets);
  assert.deepEqual(disk(),before);
  for (const protect of ['Other','Board','Missing']) {
    assert.equal(project.proposeControl('Board',choose(sheet,[id,'#4255a1'],[protect])).status,'declined');
  }
  assert.equal(project.proposeControl('Board',choose(sheet,null)).status,'declined');
});

test('caller mutation cannot rewrite the original selection graph, revisions, choices or bounds', t => {
  const { project, root, save, disk } = setup(t), before=disk();
  const sheet = project.controlSheet('Board');
  const fingerprint = projectService(root).inspect('Board').fingerprint;
  const original = structuredClone(sheet);
  const row = sheet.rows.find(r => r[0] === 'palette.rg#enamel');
  row[3].aliases.push('New alias');
  row[3].choices[0][1]='#121212';
  row[3].also.length=0;
  row[0]='untrusted.rg#enamel';
  sheet.rows.find(r=>r[0]==='palette.rg#copies')[3].range[1]=10000;
  sheet.columns[0]='forged';
  const typed=choose(original,['palette.rg#enamel','#4255a1']);
  const edit=project.proposeControl('Board',typed);
  edit.affectedTargets.length=0;
  assert.deepEqual(project.controlSheet('Board'),original);
  assert.equal(project.proposeControl('Board','Set body color to Indigo').value,'#4255a1');
  assert.deepEqual(project.proposeControl('Board',typed).affectedTargets,['Board','Other']);
  assert.deepEqual(disk(),before);
  for (const [file,text] of [['palette.rg',palette.replace('Body color','Body finish')],
    ['palette.rg',palette.replace('Indigo','Indigo blue')],['main.rg',entry + 'const Third = Paint\nexport Third to "again.glb"\n'],
    ['a.rg',moduleText('Left')+'// unrelated comment\n']]) {
    const prior=readFileSync(join(root,file),'utf8');
    save(file,text);
    const next=openProject(root);
    if (file === 'palette.rg') assert.equal(projectService(root).inspect('Board').fingerprint,fingerprint);
    assert.notEqual(next.controlSheet('Board').sheetRevision,original.sheetRevision);
    assert.throws(()=>next.proposeControl('Board',typed),{code:'RG411'});
    assert.deepEqual(project.controlSheet('Board'),original);
    save(file,prior);
  }
  assert.throws(()=>project.proposeControl('Other',typed),{code:'RG411'});
  assert.throws(()=>project.controlSheet('Unknown'),{code:'RG404'});
});

test('untrusted selections must be exact tuples of primitive literals and cannot invoke accessors', t => {
  const { project,disk } = setup(t), before=disk(), sheet = project.controlSheet('Board');
  const id='palette.rg#enamel', pair=[id,'#4255a1'];
  let reads=0;
  const poison = { get selection() { reads++; return pair; },sheetRevision:sheet.sheetRevision };
  const getter = Object.defineProperty([id,null],'1',{get(){ reads++; return '#4255a1'; }});
  const fake = Object.create(Array.prototype,{length:{get(){ reads++; return 2; }}});
  const proxy = new Proxy(pair,{get(){reads++;return null;}});
  for(const bad of [null,{},poison, {selection:pair}, {...choose(sheet,pair),extra:'field'}, Object.create(choose(sheet,pair)),
    choose(sheet,pair,'Other'),choose(sheet,pair,[false]),choose(sheet,pair,Array(1)),
    ...[getter,proxy,fake,[],[id],[id,'#4255a1','extra'],[pair,pair],Object.assign([...pair],{extra:true}),
      [id,{}],[id,1n],[id,null],[id,Symbol('q')],Array(2),{id,value:'red'}].map(selection=>choose(sheet,selection))]) {
    assert.throws(()=>project.proposeControl('Board',bad),{code:'RG429'});
  }
  assert.equal(reads,0);
  for(const selection of [['Tint','#112233'],['palette.rg#delay',410],[id,'cyan'],[id,'Indigo'],[id,'#005396'],
    ['a.rg#color','#445566'],['palette.rg#copies','4'],['palette.rg#copies',3],['palette.rg#copies',3.1],
    ['palette.rg#copies',Infinity],['palette.rg#copies',NaN],['palette.rg#amount',1.1],['__proto__','#ae17a1']]) {
    assert.equal(project.proposeControl('Board',choose(sheet,selection)).status,'declined');
  }
  const title=project.controlSheet('Title');
  for(const value of ['\udfff','A\u202eBC','bad\nlabel','x'.repeat(4097)]) {
    assert.equal(project.proposeControl('Title',choose(title,['palette.rg#title',value])).status,'declined');
  }
  const raw='"; export Wrong to "x.glb" //';
  assert.equal(project.proposeControl('Title',choose(title,['palette.rg#title',raw])).after,JSON.stringify(raw));
  assert.deepEqual(disk(),before);
});

test('locked package controls are listed but cannot be changed', t => {
  const {root,save} = setup(t);
  save('riffglass.package.json',JSON.stringify({ format:1,name:'tint',version:'1.0.0',license:'MIT',entry:'theme.rg' }));
  save('theme.rg','pub const ink: String = control("#654321")\n');
  const kit = bundle(root);
  copyFileSync(join(root,kit.output),join(root,'tint.rgpack'));
  save('riffglass.json',JSON.stringify({format:1,entry:'main.rg',dependencies:{tint:'tint.rgpack'}}));
  save('main.rg','use "@tint"\nconst Piece = box(1m, 1m, 1m).paint(ink)\nexport Piece to "piece.glb"\n');
  installPackages(root);
  const p = openProject(root), sheet=p.controlSheet('Piece');
  assert.equal(sheet.rows[0][3].readOnly,true);
  assert.equal(p.proposeControl('Piece',choose(sheet,[sheet.rows[0][0],'#122233'])).status,'declined');
});
