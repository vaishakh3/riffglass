// The sampler sees only the two sources, their public sheets and paths,
// and ordered English requests. The order never consults an answer key.
import assert from 'node:assert/strict';
import { parse } from '../../../src/parser.mjs';
import { hash } from '../../../src/project.mjs';
import { offsets } from '../../../src/source-spans.mjs';
import { partGrammar } from '../field-choice.mjs';
import { seed, system } from '../field-trials/protocol.mjs';
import { json } from '../literal/records.mjs';
import { keys } from '../space-trials/assets.mjs';
import { directions } from '../space-trials/judge.mjs';

export const arms = ['source', 'excerpt', 'guided'];
export const orders = ['012', '120', '201', '102', '021', '210'];
export const checks = 'Return null if the request needs more than one row or any blocked row. ' +
  'Add a signed change to the saved value. Check the result against the range.\nBlocked [part,field] rows\n';

// The private preflight requires every primitive to end in namedPart.
// Keep whole original declarations, including fixed pieces, in file order.
export function excerpt(source) {
  const starts = offsets(source), blocks = [];
  const at = loc => starts[loc.line - 1] + loc.column - 1;
  parse('main.rg', source, (decl, first, last) => {
    if (decl.kind === 'const' && decl.value.kind === 'method' && decl.value.name === 'namedPart') {
      blocks.push(source.slice(at(first), at(last) + last.length));
    }
  });
  assert.ok(blocks.length >= 4 && blocks.length <= 10);
  return blocks.join('\n');
}

function card(model) {
  keys(model, ['source', 'sheet', 'files']);
  const { source, sheet, files } = model;
  keys(sheet, ['target', 'unit', 'columns', 'rows']);
  assert.ok(typeof source === 'string' && Buffer.byteLength(source) <= 4096 && sheet.rows.length === 6);
  assert.ok(files.length === 2 && files[0].name === sheet.target);
  for (const file of files) keys(file, ['name', 'path']);
  return { ...model, short: excerpt(source), grammar: partGrammar(sheet), used: 0 };
}

export function sequence(deck) {
  keys(deck, ['models', 'requests']);
  assert.ok(deck.models.length === 2 && deck.requests.length === 12);
  const models = deck.models.map(card);
  assert.notEqual(models[0].sheet.target, models[1].sheet.target);
  const schedule = [], inputs = [];
  for (const [i, item] of deck.requests.entries()) {
    keys(item, ['target', 'request']);
    const { target, request } = item;
    assert.ok(typeof request === 'string' && request.length && Buffer.byteLength(request) <= 512);
    const model = models.find(m => m.sheet.target === target);
    assert.ok(model && model.used < orders.length);
    const { source, sheet, files, short, grammar } = model;
    const locks = request.endsWith(' Keep ' + files[1].path + ' unchanged.') ? [files[1].name] : [];
    const blocked = sheet.rows.filter(row => row[4].some(name => locks.includes(name))).map(row => row.slice(0, 2));
    const fields = JSON.stringify({ ...sheet, exports: files, locks });
    const id = 'item-' + String(i + 1).padStart(2, '0');
    for (const digit of orders[model.used++]) {
      const arm = arms[digit];
      const evidence = arm === 'source' ? 'main.rg\n' + source : 'main.rg excerpt\n' + short;
      const blocks = [directions, evidence, 'Sheet\n' + fields];
      if (arm === 'guided') blocks.push(checks + JSON.stringify(blocked));
      const prompt = [...blocks, 'Request\n' + request].join('\n\n');
      inputs.push({ system, prompt, grammar, seed });
      schedule.push({ id, target, kind: 'turn', arm, seed, system: hash(system), grammar: hash(grammar), prompt: hash(prompt) });
    }
  }
  return { schedule, inputs, references: new Map(), requestsSha256: hash(json(deck)),
    score: () => ({ status: 'recorded' }),
    summarize: (slots, rows) => ({ scheduled: slots.length, recorded: rows.length }) };
}
