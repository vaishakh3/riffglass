import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compile, encodeProgram, reachable } from '../src/compiler.mjs';
import { applyControlPatch, controlKey, controlPatch } from '../src/control-value.mjs';
import { formatModule } from '../src/format.mjs';
import { build } from '../src/jobs.mjs';
import { SymbolIndex } from '../src/lsp/symbols.mjs';
import { projectService } from '../src/mcp/project-service.mjs';
import { loadProject } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const compileSource = (source, index) => compile('main.rg', () => source, index).declarations;
const metadata = source => compileSource(source).get('main.rg#item').control;
const int = options => `const item: Int = control(0, min = -2, max = 4, step = 2, ${options})`;
const string = options => `const item: String = control("#aBcDef", ${options})`;

test('static metadata survives formatting and symbol inspection, outside the executable program', () => {
  const source = [
    'fn choice(name: String,value: Int) -> Int { return value }',
    'const existing = choice("unrelated", 3)',
    'pub const item: Int = control(0,min=-2,max=4,step=2,',
    ' aliases=["Sun","Half  turn"], choices=[choice("Sun",-1),choice("Waxing",1)])',
    'const lamp: Bool=control(true,choices=[choice("On",true),choice("Off",false)])',
    'const label: String=control("A",choices=[choice("ID", "  Élan  ")])',
  ].join('\n');
  const formatted = formatModule('main.rg', source).text;
  assert.equal(formatModule('main.rg', formatted).text, formatted);
  const index = new SymbolIndex();
  const graph = compileSource(formatted, index);
  const item = graph.get('main.rg#item');
  assert.deepEqual(item.control.aliases, ['Sun', 'Half turn']);
  assert.deepEqual(item.control.choices, [{ label: 'Sun', value: -1 }, { label: 'Waxing', value: 1 }]);
  assert.deepEqual(graph.get('main.rg#lamp').control.choices.map(c => c.value), [true, false]);
  assert.equal(graph.get('main.rg#label').control.choices[0].value, '  Élan  ');
  assert.equal(index.modules.get('main.rg').find(s => s.name === 'item').node, item);
  assert.equal(item.refs.size, 0);
  assert.equal(item.value.kind, 'number');
  assert.equal(encodeProgram([['main.rg#item', item]]).language, encodeProgram([...compileSource('pub ' + int('label = "Old"'))]).language);
  assert.equal(controlKey(' ＳＵＮ\t  Ríse '), 'sun ríse');
  assert.deepEqual(Object.keys(metadata(int('label = "Old"'))).sort(),
    ['description', 'kind', 'label', 'location', 'max', 'min', 'step', 'unit', 'value']);
});

test('invalid metadata points to its source, without invoking user code or coercing values', () => {
  const bad = (source, code = 'RG429') => assert.throws(() => compileSource(source), error =>
    error.code === code && error.location.file === 'main.rg' && error.location.column > 1, source);
  for (const options of [
    'aliases = []', 'aliases = "Sun"', 'aliases = [" "]', 'aliases = ["A", "Ａ"]',
    'aliases = ["Hot   Tea", " hot tea "]', 'aliases = ["A"], aliases = ["B"]',
    'aliases = ["A" + "B"]', 'aliases = [name]', 'aliases = ["' + 'x'.repeat(65) + '"]',
    'aliases = ' + JSON.stringify(Array.from({ length: 13 }, (_, i) => 'A' + i)),
    'choices = []', 'choices = ["A"]', 'choices = [other("A", 2)]', 'choices = [choice("A", 2, 3)]',
    'choices = [choice("A", value = 2)]', 'choices = [choice("A", 1 + 1)]',
    'choices = [choice("  ", 1)]', 'choices = [choice("A", 5)]', 'choices = [choice("A", -3)]',
    'choices = [choice("RÉD", 2), choice("re\u0301d", 3)]', 'choices = [choice("' + 'x'.repeat(65) + '", 1)]',
    'choices = [' + Array.from({ length: 13 }, (_, i) => 'choice("A' + i + '", 1)').join(', ') + ']',
    'format = "hex6"',
  ]) bad(int(options));
  bad('const item: Float = control(1.2, min = 0, max = 2, step = 1, choices = [choice("A", 1.0)])');
  bad('const item: Bool = control(true, choices = [choice("A", 1)])', 'RG204');
  bad(int('choices = [choice("A", 1.0)]'), 'RG204');
  bad(int('choices = [choice("A", 1s)]'), 'RG204');
  bad(string('choices = [choice("A", false)]'), 'RG204');
  bad(string('choices = [choice("A", "' + 'x'.repeat(129) + '")]'));
  bad(string('aliases = [true]'), 'RG204');
  bad(string('format = "hex"'));
  bad(string('format = 1'), 'RG204');
  bad(string('choices = [choice("A", "blue")], format = "hex6"'));
  bad(string('format = "hex6"').replace('#aBcDef', '#abc'));
  bad('const item = control("word", aliases = ["A"])');
  assert.equal(metadata(string('choices = [choice("A", "' + 'x'.repeat(128) + '")]')).choices[0].value.length, 128);
});

test('metadata names stay printable, distinct and bounded while preset values remain data', () => {
  for (const value of ['\u200B', '\u3164', '\u202Dabc', 'x\u001B[2J', 'x\u0000', '\uD800']) {
    const label = JSON.stringify(value);
    for (const option of [`aliases = [${label}]`, `choices = [choice(${label}, 1)]`]) {
      assert.throws(() => metadata(int(option)), { code: 'RG429' });
    }
  }
  const data = 'raw\n<id> \u{1F3A5}';
  const name = 'A'.repeat(64);
  const aliases = [name, ...Array.from({ length: 11 }, (_, i) => 'Alias ' + i)];
  const choices = aliases.map(key => `choice("${key}", ${JSON.stringify(data)})`);
  const result = metadata(string(`aliases = ${JSON.stringify(aliases)}, choices = [${choices.join(', ')}]`));
  assert.deepEqual(result.aliases, aliases);
  assert.equal(result.choices.length, 12);
  assert.deepEqual(result.choices[0], { label: name, value: data });
});

test('only safe integer presets are accepted and quantity controls still retain exact units', () => {
  const withPreset = value => int(`choices = [choice("Top", ${value})]`).replace('max = 4', 'max = 9007199254740991');
  assert.equal(metadata(withPreset('9007199254740991')).choices[0].value, Number.MAX_SAFE_INTEGER);
  for (const value of ['9007199254740992', '-9007199254740992', '9'.repeat(400)]) {
    assert.throws(() => metadata(withPreset(value)), { code: 'RG203' });
  }
  for (const [type, unit] of [['Time', 'ms'], ['Time', 's'], ['Length', 'm'], ['Angle', 'deg'], ['Pixels', 'px']]) {
    const source = `const item: ${type} = control(1${unit}, min = 0${unit}, max = 5${unit}, step = 1${unit}, aliases = ["Alt"])`;
    const decl = compileSource(source).get('main.rg#item');
    assert.equal(controlPatch(source, decl, 2).after, '2' + unit);
    assert.throws(() => metadata(source.replace('aliases = ["Alt"]', `choices = [choice("Alt", 1${unit})]`)), { code: 'RG429' });
  }
});

test('preset lists are open and hex6 edits replace just the authored literal', () => {
  const patch = (source, value) => {
    const declaration = compileSource(source).get('main.rg#item');
    return applyControlPatch(source, controlPatch(source, declaration, value));
  };
  const source = string('aliases = ["Émail"], format = "hex6", choices = [choice("Ice", "#aBcDef")]') + ' // keep\r\n';
  for (const value of ['plum', ' #123456', '#abc', '#12345678', '#12345z', '#123456\n', 1]) {
    assert.throws(() => patch(source, value), { code: 'RG429' });
  }
  assert.equal(patch(source, '#aBcDef'), source);
  assert.equal(patch(source, '#Fad092'), source.replace('#aBcDef', '#Fad092'));
  assert.equal(metadata(patch(string('choices = [choice("A", "B")]'), 'Élan')).value, 'Élan');
  assert.equal(metadata(patch(int('choices = [choice("One", 1)]'), 3)).value, 3);
});

test('metadata edits reuse both exports and require a fresh source revision', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-control-metadata-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const path = join(root, 'main.rg');
  const plain = readFileSync(path, 'utf8');
  const annotated = plain.replace('label = "Deck finish"', 'label = "Deck finish", aliases = ["Paint"], format = "hex6"');
  const run = () => {
    const project = loadProject(root);
    return [...project.program.exports.values()].map(target => {
      const control = reachable(project.program, target.id, target.settings).get('main.rg#deckFinish').control;
      const result = build(project, target);
      return { ...result, format: control.format };
    });
  };
  const base = run();
  assert.equal(base.length, 2);
  assert.ok(base.every(result => result.cached === false && result.format === undefined));
  const service = projectService(root);
  const inspect = () => service.inspect('CreekCrossing').controls.find(c => c.id === 'main.rg#deckFinish');
  const before = inspect();
  writeFileSync(path, annotated);
  assert.deepEqual(run(), base.map(row => ({ ...row, format: 'hex6', cached: true })));
  const current = inspect();
  assert.deepEqual(current.aliases, ['Paint']);
  const edit = { target: 'CreekCrossing', id: current.id, fingerprint: base[0].fingerprint,
    expectedSha256: current.sha256, value: '#123456', apply: true };
  assert.throws(() => service.editControl({ ...edit, expectedSha256: before.sha256 }), { code: 'RG411' });
  assert.throws(() => service.editControl({ ...edit, value: 'lime' }), { code: 'RG429' });
  assert.equal(readFileSync(path, 'utf8'), annotated);
  assert.equal(service.editControl(edit).details.applied, true);
  assert.equal(readFileSync(path, 'utf8'), annotated.replace('#4da98d', '#123456'));
  for (const [i, result] of run().entries()) {
    assert.equal(result.cached, false);
    assert.notEqual(result.fingerprint, base[i].fingerprint);
  }
});
