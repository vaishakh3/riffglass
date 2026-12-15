// node run.mjs /path/to/riffglass > report.json
// Uses only the SDK entry point from the local, trusted checkout. No model, render, build or writes.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const root = import.meta.dirname;
const checkout = resolve(process.argv[2] ?? '.');
const read = name => readFileSync(join(root, name), 'utf8');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const verify = () => {
  for (const row of read('freeze.sha256').trim().split('\n')) {
    const [hash, name] = row.split('  ');
    assert.equal(digest(read(name)), hash, name);
  }
};
const modules = ['api', 'project', 'project-controls', 'control-direction', 'control-value'];
const sdk = Object.fromEntries(modules.map(key => [key, digest(readFileSync(join(checkout,'src',key+'.mjs')))]));
const { controls, cases } = JSON.parse(read('suite.json'));
const source = read('project/main.rg');
const sourceHash = digest(source);
const names = [...new Set(Object.values(controls).flatMap(([, , consumers]) => consumers))].sort();
const units = { String:'', Bool:'', Int:'', Length:'m', Angle:'deg', Float:'', Time:'ms' };
const equal = (a,b) => typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 : a === b;
function parse(text, type) {
  if (type === 'String') return JSON.parse(text);
  if (type === 'Bool') return text === 'true' ? true : text === 'false' ? false : null;
  const unit = units[type];
  if (typeof text !== 'string' || !text.endsWith(unit)) return null;
  const num = text.slice(0, text.length - unit.length);
  return /^[+-]?\d+(?:\.\d+)?$/.test(num) ? Number(num) : null;
}
verify();
const { openProject } = await import(pathToFileURL(join(checkout,'src/api.mjs')));
const project = openProject(join(root, 'project'));
assert.deepEqual(project.targets().map(x=>x.name).sort(),names);
const sheets = {};
for (const target of names) {
  const sheet = project.controls(target);
  const expected = Object.keys(controls).filter(key => controls[key][2].includes(target));
  assert.deepEqual(sheet.map(x=>x.name).sort(), expected.sort(), target);
  sheets[target] = new Map(sheet.map(c => [c.name,c]));
  for (const c of sheet) {
    const [type,value] = controls[c.name];
    assert.equal(c.type,type,c.name);
    assert.equal(c.unit,units[type],c.name);
    assert.equal(c.path,'main.rg',c.name);
    assert.equal(c.sha256,sourceHash,c.name);
    assert.ok(equal(c.value,value),c.name);
  }
}
function integrity(target,p) {
  if (p.target !== target) return 'wrong export';
  if (p.status === 'declined') return null;
  if (p.status !== 'proposed') return 'unknown status';
  const sheet = sheets[target].get(p.name);
  if (!sheet || sheet.id !== p.id || sheet.type !== p.type || sheet.path !== p.path) return 'unknown control';
  if (sourceHash !== p.expectedSha256 || !p.revision) return 'missing or stale source binding';
  const [type,before,exports] = controls[p.name];
  if (!Array.isArray(p.affectedTargets) || JSON.stringify([...p.affectedTargets].sort()) !== JSON.stringify([...exports].sort())) return 'wrong affected exports';
  const anchor = 'const ' + p.name + ': ' + type + ' = control(';
  const at = source.indexOf(anchor) + anchor.length;
  if (p.offset !== at || p.before !== source.slice(at,source.indexOf(',',at))) return 'wrong literal';
  if (!equal(parse(p.before,type),before) || !equal(parse(p.after,type),p.value)) return 'wrong patch value';
  if (typeof p.value !== typeof before || equal(before,p.value)) return 'unchanged or wrong type';
  if (typeof before === 'number' && (!Number.isFinite(p.value) || p.value < sheet.min || p.value > sheet.max || (type === 'Int' && !Number.isInteger(p.value)))) return 'invalid numeric value';
  if (sheet.format === 'hex6' && !/^#[a-f0-9]{6}$/i.test(p.value)) return 'invalid color';
  return null;
}
const rows = [];
for (const c of cases) {
  let result, issue;
  try {
    result = project.proposeControl(c.target,c.request);
    issue = integrity(c.target,result);
  } catch(error) {
    issue = 'exception: ' + (error.code ?? error.name) + ' ' + error.message;
  }
  let outcome = 'correct';
  if (issue) outcome = 'invalid';
  else if (result.status !== c.expect.status) outcome = result.status === 'declined' ? 'missed' : 'unsafe';
  else if (result.status === 'proposed') {
    if (result.name !== c.expect.name) outcome = 'wrong control';
    else if (!equal(result.value,c.expect.value)) outcome = 'wrong value';
  }
  rows.push({...c, result, outcome, issue});
}
verify();
const tally = records => records.reduce((a,r) => { a[r.outcome] = (a[r.outcome] ?? 0) + 1; return a; },{total:records.length});
const by = key => Object.fromEntries(Object.entries(Object.groupBy(rows,key)).map(([name,records])=>[name,tally(records)]));
console.log(JSON.stringify({ suite:digest(read('suite.json')), freeze:digest(read('freeze.sha256')), sdk, node:process.version, stats:{overall:tally(rows),byExpectation:by(c => c.expect.status),byCategory:by(c=>c.category)}, rows },null,2));
