// The sampler sees the public part sheet and the request, never a key,
// selected field, label, witness, proof, score or earlier answer.
import assert from 'node:assert/strict';
import { hash } from '../../../src/project.mjs';
import { partGrammar } from '../field-choice.mjs';
import { seed, system } from '../field-trials/protocol.mjs';
import { json } from '../literal/records.mjs';
import { keys } from '../space-trials/assets.mjs';
import { directions as source } from '../space-trials/judge.mjs';

export const arms = ['also', 'locked'];
export const directions = source + ' A locked value of true means that changing the row would affect a protected export.';
export const order = [0, 6, 5, 3, 4, 2, 1, 7];
export const first = [0, 1, 0, 1, 1, 0, 1, 0];

export function locks(request, files) {
  return request.endsWith(' Keep ' + files[1].path + ' unchanged.') ? [files[1].name] : [];
}

// Private preflight compares this projection against the actual SDK output
// for every request. The public runner needs no access to the project.
export function locked(sheet, names) {
  return { ...sheet, columns: [...sheet.columns.slice(0, 4), 'locked'],
    rows: sheet.rows.map(row => [...row.slice(0, 4), row[4].some(x => names.includes(x))]) };
}

export function sequence(deck) {
  keys(deck, ['models', 'requests']);
  assert.ok(deck.models.length === 2 && deck.requests.length === 8);
  const models = deck.models.map(model => {
    keys(model, ['source', 'sheet', 'files']);
    const { source, sheet, files } = model;
    keys(sheet, ['target', 'unit', 'columns', 'rows']);
    assert.ok(typeof source === 'string' && Buffer.byteLength(source) <= 4096 && sheet.rows.length === 6);
    assert.ok(files.length === 2 && files[0].name === sheet.target);
    for (const file of files) keys(file, ['name', 'path']);
    return { ...model, grammar: partGrammar(sheet) };
  });
  assert.notEqual(models[0].sheet.target, models[1].sheet.target);
  const schedule = [], inputs = [];
  for (const [i, item] of deck.requests.entries()) {
    keys(item, ['target', 'request']);
    const { target, request } = item;
    assert.ok(typeof request === 'string' && request.length && Buffer.byteLength(request) <= 512);
    const { source, sheet, files, grammar } = models.find(m => m.sheet.target === target);
    const names = locks(request, files), id = 'item-' + String(i + 1).padStart(2, '0');
    for (const arm of first[i] ? arms.toReversed() : arms) {
      const view = arm === 'also' ? sheet : locked(sheet, names);
      const fields = JSON.stringify({ ...view, exports: files, locks: names });
      const prompt = [directions, 'main.rg\n' + source, 'Sheet\n' + fields, 'Request\n' + request].join('\n\n');
      inputs.push({ system, prompt, grammar, seed });
      schedule.push({ id, target, kind: 'turn', arm, seed, system: hash(system), grammar: hash(grammar), prompt: hash(prompt) });
    }
  }
  return { schedule, inputs, references: new Map(), requestsSha256: hash(json(deck)),
    score: () => ({ status: 'recorded' }),
    summarize: (slots, rows) => ({ scheduled: slots.length, recorded: rows.length }) };
}
