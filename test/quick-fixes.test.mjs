import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Diagnostic } from '../src/diagnostic.mjs';
import { loadProject } from '../src/project.mjs';
import { fixesFor } from '../src/quick-fixes.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));

test('offers the member a misspelled method, field or enum variant was meant to be', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-fixes-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync(process.execPath, [cli, 'init', root, '--template', 'asset']);
  const source = readFileSync(join(root, 'main.rg'), 'utf8');
  const check = (path, text) => {
    try {
      loadProject(root, new Map(), { overlay: new Map([[path, text]]) });
    } catch (error) {
      if (!(error instanceof Diagnostic)) throw error;
      return error;
    }
  };
  const fixes = text => fixesFor(check('main.rg', text), new Map([['main.rg', text]]), [], check);
  const titles = text => fixes(text).map(fix => [fix.title, fix.remaining?.code]);

  assert.deepEqual(titles(source.replace('side.namespaceParts("west")', 'side.namespacParts("west")')), [['Replace namespacParts with namespaceParts', undefined]]);
  const [fix] = fixes(source.replace('.namedPart("deck")', '.namdPart("deck")'));
  const lines = source.replace('.namedPart("deck")', '.namdPart("deck")').split('\n');
  assert.equal(lines[fix.line - 1].slice(fix.column - 1, fix.column - 1 + fix.length), 'namdPart');
  assert.equal(fix.replacement, 'namedPart');

  assert.deepEqual(titles(source.replace('box(settings.width, 0.2m', 'box(settings.widht, 0.2m')), [['Replace widht with width', undefined]]);
  const enums = `${source}\nenum Finish { Oiled, Painted, Bare }\nfn finish(wet: Bool) -> Finish {\n    return Finish.Pianted()\n}\n`;
  assert.deepEqual(titles(enums), [['Replace Pianted with Painted', undefined]]);
  const arms = enums.replace('Finish.Pianted()', 'Finish.Painted()')
    + 'fn coats(finish: Finish) -> Int {\n    match finish {\n        Oild { return 1 }\n        Painted { return 2 }\n        Bare { return 0 }\n    }\n}\n';
  assert.deepEqual(titles(arms), [['Replace Oild with Oiled', undefined]]);

  // A match short of arms gets one empty arm for each, with its payload named, before it closes.
  const apply = (text, fix) => {
    const lines = text.split('\n');
    const at = lines.slice(0, fix.line - 1).reduce((sum, line) => sum + line.length + 1, 0) + fix.column - 1;
    return text.slice(0, at) + fix.replacement + text.slice(at + fix.length);
  };
  const short = `${source}\nenum Coat { Bare, Oiled(coats: Int), Painted(color: String, coats: Int) }\nfn count(coat: Coat) -> Int {\n    var total = 0\n`
    + '    match coat {\n        // } not the end\n        Oiled(coats) { total = coats }\n    }\n    return total\n}\n';
  const [added] = fixes(short);
  assert.deepEqual([added.title, added.remaining], ['Add arms for Bare, Painted', undefined]);
  assert.match(apply(short, added), /\n {8}Oiled\(coats\) \{ total = coats \}\n {8}Bare \{ \}\n {8}Painted\(color, coats\) \{ \}\n {4}\}\n {4}return total/);
  assert.equal(check('main.rg', apply(short, added)), undefined);
  // Where each arm must return, the empty arms are still offered, with what is left to do.
  const owing = `${source}\nfn some(given: Option<Int>) -> Int {\n    match given {\n        Some(value) { return value }\n    }\n}\n`;
  const [none] = fixes(owing);
  assert.deepEqual([none.title, none.remaining.code], ['Add an arm for None', 'RG203']);
  assert.match(apply(owing, none), /\n {8}None \{ \}\n {4}\}\n\}\n$/);
  assert.deepEqual(fixes(owing.replace(/match given \{\n\s+(.+)\n\s+\}/, 'match given { $1 }')), [], 'A match on one line is left alone.');

  // A call short of an argument of a plain type gets it by name, with a placeholder to replace.
  const lacking = source.replace('box(0.08m, 0.8m, 0.08m)', 'box(0.08m, 0.8m)');
  const [depth] = fixes(lacking);
  assert.deepEqual([depth.title, depth.replacement, depth.remaining], ['Add depth = 1m', ', depth = 1m', undefined]);
  assert.ok(apply(lacking, depth).includes('box(0.08m, 0.8m, depth = 1m).paint'));
  const empty = source.replace('box(0.08m, 0.8m, 0.08m)', 'box()');
  const [width] = fixes(empty);
  assert.deepEqual([width.title, width.replacement, width.remaining.message], ['Add width = 1m', 'width = 1m', 'Missing argument height.']);
  assert.ok(apply(empty, width).includes('box(width = 1m).paint'));
  assert.deepEqual(titles(source.replace('box(0.08m, 0.8m, 0.08m)', 'box(0.08m, // wide\n        0.8m // tall\n    )')), [], 'An argument is not written into a comment.');
  // An argument that is a mesh, a record or a list has no placeholder: no fix.
  assert.deepEqual(titles(source.replace('merge(railParts)', 'merge()')), []);

  // A bare number where a length belongs, as an argument or beside a length in a sum, gets the unit.
  const bare = source.replace('box(0.08m, 0.8m, 0.08m)', 'box(0.08, 0.8m, 0.08m)');
  const [meters] = fixes(bare);
  assert.deepEqual([meters.title, meters.replacement, meters.length, meters.remaining], ['Write 0.08 as 0.08m', 'm', 0, undefined]);
  assert.equal(apply(bare, meters), source);
  const sum = source.replace('- settings.span / 2\n', '- settings.span / 2 + 3\n');
  assert.notEqual(sum, source);
  const [summed] = fixes(sum);
  assert.deepEqual([summed.title, summed.remaining], ['Write 3 as 3m', undefined]);
  assert.ok(apply(sum, summed).includes('- settings.span / 2 + 3m\n'));
  // A length where a time belongs, or a name rather than a number, is not a missing unit: no fix.
  assert.deepEqual(titles(source.replace('box(0.08m, 0.8m, 0.08m)', 'box(0.08m, 0.8m, 80ms)')), []);
  assert.deepEqual(titles(source.replace('box(0.08m, 0.8m, 0.08m)', 'box(settings.rails, 0.8m, 0.08m)')), []);

  // Nothing close, or a word that is not where the diagnostic points: no fix.
  assert.deepEqual(titles(source.replace('.namedPart("deck")', '.label("deck")')), []);
  assert.deepEqual(titles(source), []);
});
