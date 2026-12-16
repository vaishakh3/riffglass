import assert from 'node:assert/strict';
import { hash } from '../../../src/project.mjs';
import { parse } from '../layout-trials/cases.mjs';
import { assets, grid, hex, keys } from './assets.mjs';

export function read(bytes, expected, limit) {
  assert.ok(bytes.length > 0 && bytes.length <= limit);
  assert.equal(hash(bytes), expected, 'File digest mismatch');
  return parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

const prose = text => typeof text === 'string' && text.isWellFormed() && text.trim() === text &&
  text.length && Buffer.byteLength(text) <= 512 && !/[\p{C}\p{Zl}\p{Zp}]/u.test(text);

// Only an exact public filename and preservation sentence produce a lock.
// Never infer a constraint from the classification, twin or reference.
function locks(request, project) {
  const { name, path } = project.other;
  const suffix = ' Keep ' + path + ' unchanged.';
  const protectedFile = request.endsWith(suffix);
  const rest = protectedFile ? request.slice(0, -suffix.length) : request;
  assert.ok(prose(rest) && !/\.glb|\bunchanged\b/i.test(rest), 'Unknown or malformed export lock');
  return { body: rest, preserveTargets: protectedFile ? [name] : [] };
}

function change(expected, project) {
  keys(expected, ['part', 'field', 'value']);
  const { part, field, value } = expected;
  const binding = project.fields.find(r => r.key === part && r.field === field);
  assert.ok(binding, 'Expected an offered binding');
  assert.notEqual(value, binding.value, 'No-op key');
  if (field === 'color') assert.ok(hex(value));
  else assert.ok(grid(value) && value >= binding.range[0] && value <= binding.range[1]);
  return binding;
}

function validate(project, cases) {
  const edits = cases.filter(c => c.expected);
  assert.equal(cases.length, 6);
  assert.equal(edits.length, 4);
  const rows = edits.map(c => change(c.expected, project));
  assert.equal(new Set(rows.map(r => r.id)).size, 4);
  assert.deepEqual(new Set(rows.map(r => r.field)), new Set(project.adjustable));
  assert.ok(project.twins.every(key => rows.filter(r => r.key === key).length === 2));
  assert.equal(edits.filter(c => c.preserveTargets.length).length, 1);
  for (const [i, c] of edits.entries()) {
    assert.ok(!c.preserveTargets.some(t => rows[i].also.includes(t)), 'Locked positive');
  }
  const lengths = edits.filter(c => c.expected.field !== 'color');
  for (const unit of ['cm', 'mm']) {
    assert.ok(lengths.some(c => new RegExp('\\d\\s*' + unit + '\\b', 'i').test(c.request)), 'Include ' + unit);
  }
  const refusals = cases.filter(c => !c.expected);
  assert.equal(refusals.filter(c => c.preserveTargets.length).length, 1);
  for (const { preserveTargets, witness } of refusals) {
    assert.ok(Array.isArray(witness) && witness.length === (preserveTargets.length ? 1 : 2));
    const [a, b] = witness.map(e => change(e, project));
    if (b) {
      assert.ok(a.key !== b.key && a.id !== b.id && a.field === b.field && witness[0].value === witness[1].value,
        'Expected matching edits to distinct twins');
    } else assert.ok(a.also.includes(preserveTargets[0]), 'Expected a protected export conflict');
  }
}

export async function collect(bundle) {
  keys(bundle, ['models', 'requests']);
  const projects = await assets(bundle.models);
  assert.ok(Array.isArray(bundle.requests) && bundle.requests.length === 12);
  const used = new Set(), seen = new Set();
  const cases = bundle.requests.map(item => {
    const { id, target, request, expected } = item;
    const refusal = expected === null;
    keys(item, ['id', 'target', 'request', 'expected', ...(refusal ? ['reason', 'witness'] : [])]);
    const project = projects.get(target);
    assert.ok(project && typeof id === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(id) && !used.has(id));
    assert.ok(prose(request) && !seen.has(request) && (!refusal || prose(item.reason)));
    used.add(id);
    seen.add(request);
    const { body, preserveTargets } = locks(request, project);
    assert.ok(!/main\.rg|sheetRevision|preserveTargets|namedPart|\bnull\b|[\[\]{}]/i.test(request));
    assert.ok(!project.privateNames.some(name => new RegExp('\\b' + name + '\\b', 'i').test(body)),
      'Avoid variable names and part keys');
    if (refusal) assert.ok(Array.isArray(item.witness) && [1, 2].includes(item.witness.length));
    for (const e of refusal ? item.witness : [expected]) {
      assert.ok(e && typeof e === 'object');
      if (e.field === 'color') assert.ok(hex(e.value) && request.toLowerCase().includes(e.value));
    }
    return { ...item, preserveTargets };
  });
  for (const [target, project] of projects) validate(project, cases.filter(c => c.target === target));
  return { projects, cases };
}
