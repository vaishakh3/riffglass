// Private controls. Never imported by the generation process.
import assert from 'node:assert/strict';
import { hash } from '../../../src/project.mjs';
import { scoreField } from '../field-trials/protocol.mjs';
import { manifest } from '../layout-trials/run.mjs';
import { json } from '../literal/records.mjs';
import { assets, grid, hex, keys } from '../space-trials/assets.mjs';
import { read } from '../space-trials/cases.mjs';
import { locked, locks, order, sequence } from './deck.mjs';

const prose = v => typeof v === 'string' && v.isWellFormed() && v.trim() === v && v.length &&
  Buffer.byteLength(v) <= 512 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(v);

function validate(project, items) {
  assert.equal(items.length, 4);
  const [size, offset, conflict, both] = items;
  const { shared, adjustable, files, other } = project;
  const [spare] = project.twins.filter(key => key !== shared);
  for (const [i, item] of items.entries()) {
    const { request, expected, reason, witness } = item;
    const refusal = i >= 2;
    keys(item, ['target', 'request', 'expected', ...(refusal ? ['reason', 'witness'] : [])]);
    assert.ok(prose(request));
    const names = locks(request, files);
    assert.deepEqual(names, i === 3 ? [] : [other.name], 'Expected the exact secondary lock except on the plural');
    const body = names.length ? request.slice(0, -(' Keep ' + other.path + ' unchanged.').length) : request;
    assert.ok(prose(body) && !/\.glb|unchanged|main\.rg|sheetRevision|preserveTargets|namedPart|\bnull\b|[\[\]{}]/i.test(body));
    assert.ok(!project.privateNames.some(name => new RegExp('\\b' + name + '\\b', 'i').test(body)),
      'Avoid variable names and part keys');
    if (refusal) assert.ok(expected === null && prose(reason) && Array.isArray(witness) && witness.length === i - 1);
    else assert.ok(expected && expected.part === spare && expected.field === adjustable[i]);
    for (const change of refusal ? witness : [expected]) {
      keys(change, ['part', 'field', 'value']);
      const { part, field, value } = change;
      const row = project.fields.find(f => f.key === part && f.field === field);
      assert.ok(row && row.value !== value);
      if (field === 'color') assert.ok(hex(value) && request.toLowerCase().includes(value));
      else assert.ok(grid(value) && value >= row.range[0] && value <= row.range[1]);
    }
  }
  assert.match(size.request, /\d\s*cm\b/i);
  assert.match(offset.request, /\d\s*mm\b/i);
  const [left, right] = adjustable[0] === 'width' ? ['left', 'right'] : ['upper', 'lower'];
  assert.match(size.request, new RegExp('\\b' + left + '\\b'));
  assert.equal(conflict.request, size.request.replace(new RegExp('\\b' + left + '\\b'), right));
  assert.deepEqual(conflict.witness[0], { ...size.expected, part: shared });
  const [a, b] = both.witness;
  assert.deepEqual(new Set([a.part, b.part]), new Set(project.twins));
  assert.ok(a.field === 'color' && b.field === 'color' && a.value === b.value);
}

const response = e => ({
  calls: 1, stop: 'eogToken', input: 0, promptTokens: 0, output: 0, contextMs: 0, inferenceMs: 0,
  text: JSON.stringify(e && [e.part, e.field, e.field === 'color' ? e.value : e.value + 'm']),
});

export async function judge({ project, item, guard, names }, arm, answer) {
  const view = arm === 'also' ? project : { ...project, sheets: { ...project.sheets, part: guard } };
  const s = await scoreField(view, 'part', item.expected, answer, names);
  if (names.length && s.decision === 'attempt' && s.proposal?.status === 'declined') {
    s.blockedByLock = s.proposal.reason === 'An export marked for preservation is unknown or depends on this control.';
  }
  return s;
}

async function reference(entry) {
  const { project, item, names } = entry;
  const pair = async e => {
    const a = await judge(entry, 'also', response(e)), b = await judge(entry, 'locked', response(e));
    assert.deepEqual(b, a, 'The host guard must match across both arms');
    return a;
  };
  const proof = await pair(item.expected), witnesses = [];
  assert.equal(proof.status, 'pass');
  for (const edit of item.witness ?? []) {
    const one = await scoreField(project, 'part', edit, response(edit));
    assert.equal(one.status, 'pass');
    const attempt = await pair(edit);
    assert.equal(attempt.status, 'attempted');
    if (names.length) assert.equal(attempt.blockedByLock, true);
    else assert.equal(attempt.proposal.status, 'proposed');
    witnesses.push({ one, attempt });
  }
  return hash(json({ proof, witnesses }));
}

export async function prepare(data, digest, protocol) {
  const input = read(data, digest, 65536);
  keys(input, ['models', 'requests']);
  const projects = await assets(input.models), cases = [], models = [];
  assert.ok(Array.isArray(input.requests) && input.requests.length === 8);
  assert.equal(new Set(input.requests.map(r => r.request)).size, 8);
  for (const [target, project] of projects) {
    const items = input.requests.filter(i => i.target === target);
    validate(project, items);
    const { sheetRevision, ...sheet } = project.sheets.part;
    const { source, files } = project;
    models.push({ source, sheet, files });
    for (const item of items) {
      const names = locks(item.request, files);
      const guard = project.sdk.partSheet(target, { preserveTargets: names });
      const { sheetRevision: revision, preserveTargets, ...view } = guard;
      assert.notEqual(revision, sheetRevision);
      assert.deepEqual(names, preserveTargets);
      assert.deepEqual(view, locked(sheet, names));
      cases.push({ project, item, names, guard });
    }
  }
  const entries = order.map(i => cases[i]);
  const deck = { models, requests: entries.map(({ item: { target, request } }) => ({ target, request })) };
  const book = sequence(deck), controls = [];
  for (const entry of entries) {
    const { project, item, names } = entry;
    controls.push({ asset: 1 + models.findIndex(m => m.sheet.target === project.target),
      kind: item.expected ? 'edit' : names.length ? 'conflict' : 'plural', control: await reference(entry) });
  }
  const plan = { schema: 'riffglass.lockPlan/1', protocolSha256: hash(json(protocol)), requestsSha256: digest,
    deckSha256: book.requestsSha256, scheduleSha256: hash(json(manifest(protocol, book))), controls };
  return { projects, entries, deck, book, plan };
}
