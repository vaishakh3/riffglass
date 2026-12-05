import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Diagnostic } from '../src/diagnostic.mjs';
import { loadProject } from '../src/project.mjs';
import { nameFixes } from '../src/quick-fixes.mjs';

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
  const fixes = text => nameFixes(check('main.rg', text), new Map([['main.rg', text]]), [], check);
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

  // Nothing close, or a word that is not where the diagnostic points: no fix.
  assert.deepEqual(titles(source.replace('.namedPart("deck")', '.label("deck")')), []);
  assert.deepEqual(titles(source), []);
});
