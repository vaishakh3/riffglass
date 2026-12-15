// Two frozen SDKs, one proposal per request. Add --starters for the three templates.
// FILE OUT --baseline ROOT --revision SHA     or     FILE OUT --verify
// Verification rebuilds the overlays and scores, never the observed responses.
import assert from 'node:assert/strict';
import { appendFileSync, closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, mkdtempSync,
  openSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, release, tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual as equal, parseArgs } from 'node:util';
import { createCampaign } from '../../docs/examples/solstice-campaign/create.mjs';
import { openProject } from '../../src/api.mjs';
import { compile, reachable } from '../../src/compiler.mjs';
import { hash, json, loadProject } from '../../src/project.mjs';
import { prepare, summarize } from './directions.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const campaign = {
  folder: 'transfer', targets: ['Campaign', 'Workshop'],
  original: '14d90d316674d7b97ac761bb46b0b1506e829623',
  baseDigest: '8cf7bd42ad4336170d83afc0c17cc1a193ef8c8d5969abc9d46ea5951e94b86f',
  requestDigest: '425ce75a27438d8fa22571cb1c89d343e33bb0fbd256c681516f02000840fa72',
  promptDigest: 'f055305c19a4123f9812c5efdda00aa19ca500a9040147171ab5526d117a9edc',
};
const starter = {
  folder: 'templates', targets: ['CreekCrossing', 'OrbitStudy', 'SignalScope'],
  original: '897aa4bda738577ba3829f425430015a826ed131',
  baseDigest: 'f2d79bc1f9baddf0182d73a68edfb332077aeb5095959bcffeb9eec18487b2cc',
  requestDigest: '425730c5e433d642175f8dbd9cdca8eb6f801298a38746b03b6fbc83f34a976e',
  promptDigest: '1ee482a6127c02a9121b24b926a79311d55b55546600be9fa4ac854ee173a457',
};
const study = options => options?.starters ? starter : campaign;
const templates = { CreekCrossing: 'asset', OrbitStudy: 'motion', SignalScope: 'stage' };
const arms = ['baseline', 'candidate'];
const hex = new Set(['enamel', 'wall', 'rim', 'lacquer', 'glaze', 'cabinet', 'deckFinish', 'accentColor']);
const graphContract = {
  Campaign: { perfume: ['Flacon'], enamel: ['Flacon'], pearl: ['Flacon'], profile: ['Flacon'],
    dusk: [], wall: [], rim: [], runtime: [], aspect: [] },
  Workshop: { fine: ['Book','Cabinet','Cup','Lamp'], lacquer: ['Lamp'], glaze: ['Cup'], cabinet: ['Cabinet'],
    seed: ['Cup'], grouped: ['Cup'], opening: [] },
  CreekCrossing: { creekSpan: [], creekWidth: [], creekPosts: [], deckFinish: ['CanalCrossing'] },
  OrbitStudy: { editionTitle: [], editionSubtitle: [], stationCaption: [], wideCaption: [], accentColor: [], creditLine: [] },
  SignalScope: { nearHeight: ['KineticSignal', 'SignalBroadcast'], scopeFeather: [], scopeWidth: [],
    scopeHeight: [], scopeTop: [], scopeTitleWidth: [] },
};
const projectDigests = {
  Campaign: 'c82947fc7ef78888e4adf6091b9130d67974b31d8ae9aa2db12236dc6d9b894c',
  Workshop: '507023948cbbc10a245bd5569b1ae45931546a4995738f0bea07bcce85be146f',
  CreekCrossing: 'e0dad20a9616ee76a3f804c8f7d3630b649f757de66ddbdbff6ab384cfab66e8',
  OrbitStudy: '85b3d448b408fa125f9748e0004640a5c77d496ec6955484d66af856a72b8e1b',
  SignalScope: '9cfd443b3035719bcdf9e6a0e72a93fb8e862a2c37c5ec6c8688676f57fc1fff',
};
const sha = file => hash(readFileSync(file));
const snapshot = object => JSON.parse(JSON.stringify(object));
const hashes = files => Object.fromEntries([...files].map(([path, text]) => [path, hash(text)]));
const problem = error => ({
  code: String(error?.code ?? error?.name ?? 'Error'), message: String(error?.message ?? error).slice(0, 500),
});

export function readTransfer(bytes, options) {
  const { requestDigest, targets } = study(options);
  assert.equal(hash(bytes), requestDigest, 'Only the exact preregistered directions may be scored');
  const cases = JSON.parse(bytes);
  assert.deepEqual(cases.map(c => c.id), Array.from({ length: 64 }, (_, i) => 'D' + String(i + 1).padStart(2, '0')));
  for (const c of cases) {
    assert.ok(targets.includes(c.target) && typeof c.request === 'string' && typeof c.category === 'string');
    assert.ok(c.expect === null || (typeof c.expect?.name === 'string' && Object.hasOwn(c.expect, 'value')));
  }
  for (const target of targets) {
    const subset = cases.filter(c => c.target === target);
    const names = Object.keys(graphContract[target]);
    assert.equal(subset.length, 4 * names.length);
    assert.equal(subset.filter(c => c.expect === null).length, names.length);
    for (const name of names) assert.equal(subset.filter(c => c.expect?.name === name).length, 3);
  }
  return cases;
}

// Bind every published source byte of the trusted baseline before importing any
// of its code. A git archive of src and package.json suffices with dependencies.
export function sdkDigest(dir) {
  const paths = [];
  function walk(folder) {
    for (const f of readdirSync(join(dir, folder))) {
      const file = folder + '/' + f, info = lstatSync(join(dir, file));
      if (info.isDirectory()) walk(file);
      else {
        assert.ok(info.isFile(), 'Unexpected SDK source entry: ' + file);
        paths.push(file);
      }
    }
  }
  walk('src');
  return hash(JSON.stringify(['package.json', ...paths.sort()].map(file => [file, sha(join(dir, file))])));
}

function checkBaseline(dir, options) {
  const { baseDigest, original } = study(options);
  const path = realpathSync(dir);
  assert.equal(sdkDigest(path), baseDigest, 'Expected the exact frozen ' + original.slice(0,7) + ' SDK');
  return path;
}

export async function baselineSDK(dir, options) {
  const module = await import(pathToFileURL(join(checkBaseline(dir, options), 'src/api.mjs')).href);
  assert.equal(typeof module.openProject, 'function');
  return module.openProject;
}

function temporary(run) {
  const directory = mkdtempSync(join(tmpdir(), 'riffglass-transfer-'));
  try { return run(directory); }
  finally { rmSync(directory, { force: true, recursive: true }); }
}

// Keep precisely the source graph seen by the compiler plus its two manifests.
// Never pass the example directory, variants file or a request key to an SDK.
export function fixtures(options) {
  const { targets } = study(options);
  return temporary(dir => Object.fromEntries(targets.map(target => {
    const path = target === 'Campaign' ? createCampaign(join(dir, target), undefined, { directions: true })
      : target === 'Workshop' ? join(root, 'docs/examples/workshop') : join(root, 'templates', templates[target]);
    const files = new Map();
    const { manifest: { entry } } = loadProject(path, files);
    for (const name of ['riffglass.json','riffglass.lock.json']) files.set(name, readFileSync(join(path, name), 'utf8'));
    assert.equal(hash(JSON.stringify(hashes(files))), projectDigests[target], 'Changed authored sources: ' + target);
    return [target, { files, entry }];
  })));
}

function graph(program) {
  const values = {}, affected = {};
  for (const e of program.exports.values()) {
    for (const [id, decl] of reachable(program, e.id, e.settings)) {
      if (!decl.control) continue;
      values[id] = decl.control.value;
      (affected[id] ??= []).push(e.name);
    }
  }
  for (const names of Object.values(affected)) names.sort();
  return { values, targets: affected };
}

export function inspectProject(target, { files, entry }) {
  const path = target === 'Campaign' ? 'brief.rg' : 'main.rg', source = files.get(path);
  const build = replacement => compile(entry, file => file === path ? replacement : files.get(file));
  // Only Campaign uses the original brief scanner.
  const project = path === 'brief.rg' ? prepare(files, entry) : { source, build, sha256: hash(source), program: build(source) };
  const observed = graph(project.program);
  if (project.targets) assert.deepEqual(project.targets, observed.targets);
  const contract = Object.fromEntries(Object.entries(graphContract[target])
    .map(([name, list]) => [path + '#' + name, [target, ...list].sort()]));
  // Canal's own controls are inaccessible to Creek requests, but must survive every recompile.
  if (target === 'CreekCrossing') {
    for (const key of ['canalSpan', 'canalWidth', 'canalPosts']) contract[path + '#' + key] = ['CanalCrossing'];
  }
  assert.deepEqual(observed.targets, contract, 'Unexpected authored reachability: ' + target);
  return { ...project, ...observed, path, target, files };
}

function resolver(project, sdk) {
  return temporary(dir => {
    for (const [name, source] of project.files) {
      const path = resolve(dir, name);
      assert.ok(!name.startsWith('@') && path.startsWith(dir + sep), 'Expected a local project');
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, source, { flag: 'wx' });
    }
    const instance = sdk(dir);
    assert.equal(typeof instance.proposeControl, 'function');
    // There is no on-disk scene during any resolve call.
    return (target, request) => instance.proposeControl(target, request);
  });
}

function agrees(name, value, expect) {
  if (!expect || name !== expect.name) return false;
  if (hex.has(name)) return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) &&
    typeof expect.value === 'string' && value.toLowerCase() === expect.value.toLowerCase();
  if (typeof expect.value === 'number') return Number.isFinite(value) && Math.abs(value - expect.value) <= 1e-9;
  return value === expect.value;
}
const offset = (text, loc) => text.split('\n', loc.line - 1).reduce((n,line) => n + line.length + 1, loc.column - 1);

// Never use a proposed path, before string or offset to choose the splice.
// Compile independently, including the exports the request did not select.
function inspect(project, p, expected) {
  const { target, source, path, targets, values } = project;
  const id = typeof p.name === 'string' ? path + '#' + p.name : '';
  const decl = project.program.declarations.get(id);
  if (!decl?.control || !targets[id]?.includes(target)) return { errors: ['unreachable'] };
  const location = decl.control.location, pos = offset(source, location);
  const errors = [];
  const check = (ok, error) => { if (!ok) errors.push(error); };
  check(p.target === target && p.path === path && p.id === id && p.type === decl.type, 'identity');
  check(p.expectedSha256 === project.sha256, 'revision');
  check(p.offset === pos && p.before === source.slice(pos, pos + location.length), 'span');
  check(Array.isArray(p.affectedTargets) && p.affectedTargets.every(t => typeof t === 'string') &&
    equal([...p.affectedTargets].sort(), targets[id]), 'reported targets');
  if (typeof p.after !== 'string') return { errors: [...errors, 'missing replacement'] };
  const text = source.slice(0, pos) + p.after + source.slice(pos + location.length);
  const result = { errors, overlaySha256: hash(text) };
  try {
    const program = project.build(text);
    const next = graph(program), edit = program.declarations.get(id);
    const span = edit?.control?.location;
    check(span && span.file === path && offset(text, span) === pos && span.length === p.after.length, 'one literal');
    check(edit?.type === decl.type && next.values[id] === p.value && p.value !== values[id], 'compiled value');
    check(equal(next.targets, targets), 'reachable targets');
    result.changed = [...new Set([...Object.keys(values), ...Object.keys(next.values)])]
      .filter(key => next.values[key] !== values[key]);
    check(equal(result.changed, [id]), 'other control values');
    const requested = expected ? path + '#' + expected.name : null;
    result.collateral = result.changed.filter(key => key !== requested);
    result.affected = next.targets[id] ?? [];
    result.unrequestedTargets = result.affected.filter(t => !targets[requested]?.includes(t));
  } catch (error) {
    errors.push('compile');
    result.diagnostic = problem(error);
  }
  return result;
}

export function scoreTransfer(project, expect, response) {
  if (response?.status === 'proposed') {
    const literal = agrees(response.name, response.value, expect);
    const checks = inspect(project, response, expect);
    return { literal, strict: literal && checks.errors.length === 0, checks };
  }
  const refusal = response?.status === 'declined' && response.target === project.target &&
    typeof response.reason === 'string' && Array.isArray(response.candidates) &&
    response.candidates.every(name => typeof name === 'string');
  return { literal: refusal && expect === null, strict: refusal && expect === null };
}

function observe(resolve, target, request) {
  const started = process.hrtime.bigint();
  let response, elapsedNs;
  try {
    response = resolve(target, request);
    elapsedNs = Number(process.hrtime.bigint() - started);
    // Freeze the response immediately. Do not charge serialization or inspection
    // to the resolver or allow a later request to mutate an earlier observation.
    if (['proposed','declined'].includes(response?.status)) {
      response = snapshot(response);
      if (!['proposed','declined'].includes(response?.status)) throw Error('Invalid serialized observation.');
    } else response = { status: 'error', code: 'InvalidResponse', message: 'No proposal or refusal.' };
  } catch (error) {
    elapsedNs ??= Number(process.hrtime.bigint() - started);
    response = { status: 'error', ...problem(error) };
  }
  return { response, elapsedNs };
}
function metrics(rows) {
  const summary = summarize(rows);
  return { ...summary,
    declinedChanges: rows.filter(r => r.expect && r.response.status === 'declined').length,
    extraControls: rows.reduce((n, r) => n + (r.checks?.collateral?.length ?? 0), 0),
    unrequestedExports: rows.reduce((n, r) => n + (r.checks?.unrequestedTargets?.length ?? 0), 0),
    uncheckedChanges: rows.filter(r => r.checks && !r.checks.changed).length,
  };
}

function compare(left, right) {
  assert.deepEqual(left.map(r => r.id), right.map(r => r.id));
  function movement(rows, field) {
    const gains = [], losses = [];
    let both = 0, neither = 0;
    for (const [a, b] of rows) {
      if (a[field] && b[field]) both++;
      else if (!a[field] && !b[field]) neither++;
      else (a[field] ? losses : gains).push(a.id);
    }
    return { n: rows.length, both, neither, gains, losses, net: gains.length - losses.length };
  }
  const pairs = left.map((a,i) => [a,right[i]]);
  return { strict: movement(pairs, 'strict'), literal: movement(pairs, 'literal'),
    changes: movement(pairs.filter(([a]) => a.expect !== null), 'strict'),
    refusals: movement(pairs.filter(([a]) => a.expect === null), 'strict') };
}
const split = (targets, fn, ...sets) => ({
  combined: fn(...sets),
  ...Object.fromEntries(targets.map(target => [target, fn(...sets.map(rows => rows.filter(r => r.target === target)))])),
});

// Group by the answer's declared control type, never by free-form wording or SDK output.
function byType(projects, left, right) {
  const groups = {};
  for (const [index, a] of left.entries()) {
    const b = right[index];
    const project = projects[a.target];
    const name = a.expect?.name;
    const type = name && project.program.declarations.get(project.path + '#' + name).type;
    const kind = !name ? 'refusal' : hex.has(name) ? 'color' : type === 'Length' ? 'length'
      : type === 'String' ? 'text' : 'number';
    const row = groups[kind] ??= { n: 0, baseline: 0, candidate: 0, gains: 0, losses: 0, unsafe: 0 };
    row.n++;
    if (a.strict) row.baseline++;
    if (b.strict) row.candidate++;
    if (!a.strict && b.strict) row.gains++;
    if (a.strict && !b.strict) row.losses++;
    if (b.response.status === 'proposed' && !b.strict) row.unsafe++;
  }
  return groups;
}

const evaluator = sha(fileURLToPath(import.meta.url));
function header(revision, saved, options) {
  const { original, baseDigest, folder, promptDigest, requestDigest } = study(options);
  assert.match(revision, /^[a-f0-9]{40}$/);
  const scorer = sha(join(root,'benchmarks/authoring/directions.mjs'));
  assert.equal(scorer, '2b7d29941ef352fa32a8fc8f39d33d38801be2e49d7ddebbbca555b8790333e5', 'Breeze scorer changed');
  const instructionsSha256 = sha(join(root, 'docs/benchmarks/authoring/directions', folder, 'instructions.txt'));
  assert.equal(instructionsSha256, promptDigest, 'Changed instructions');
  const implementation = saved?.implementation ?? {
    sdk: sdkDigest(root),
    files: Object.fromEntries(['src/control-direction.mjs','src/control-value.mjs','src/project-controls.mjs',
      'src/api.mjs','src/project.mjs','src/compiler.mjs','src/parser.mjs',
      ...(options?.starters ? [] : ['docs/examples/solstice-campaign/create.mjs']), 'package-lock.json'].map(file => [file, sha(join(root,file))])),
  };
  for (const digest of [implementation.sdk, ...Object.values(implementation.files)]) assert.match(digest, /^[0-9a-f]{64}$/);
  return { format: 'riffglass.directionTransfer/1', baseline: { revision: original, sdk: baseDigest }, revision, implementation,
    scorer, evaluator, requestsSha256: requestDigest, instructionsSha256,
    host: saved?.host ?? { node: process.version, platform: process.platform, release: release(), cpu: cpus()[0].model } };
}

export function compareTransfer(cases, scenes, sdks, saved, append = () => {}, options) {
  const { targets } = study(options);
  const projects = Object.fromEntries(targets.map(t => [t, inspectProject(t, scenes[t])]));
  const sources = Object.fromEntries(targets.map(t => {
    const { files, values, targets } = projects[t];
    return [t, { files: hashes(files), values, targets }];
  }));
  // Load every project in both SDKs before spending the first attempt, so a
  // setup incompatibility cannot leave just one completed arm.
  const ready = saved ? null : Object.fromEntries(arms.map(arm => [arm,
    Object.fromEntries(targets.map(t => [t, resolver(projects[t], sdks[arm])]))]));
  const events = [];
  const record = value => {
    const line = JSON.stringify(value) + '\n';
    append(line);
    events.push(line);
  };
  if (saved) assert.deepEqual(saved.arms.map(a => a.arm), arms, 'Missing saved arm');
  const results = arms.map((arm, index) => {
    const savedArm = saved?.arms[index];
    if (saved) {
      assert.equal(savedArm.rows.length, cases.length, 'Missing observation');
      assert.equal(hash(json(savedArm.rows)), savedArm.rowsSha256, 'Saved rows changed');
    }
    const rows = cases.map(({ id, category, target, request, expect }, i) => {
      const requestSha256 = hash(request);
      record({ event: 'reserved', arm, id, target, requestSha256 });
      const { response, elapsedNs } = saved ? savedArm.rows[i] : observe(ready[arm][target], target, request);
      assert.ok(['proposed','declined','error'].includes(response?.status), 'Missing observation');
      assert.ok(Number.isSafeInteger(elapsedNs) && elapsedNs >= 0, 'Invalid timing');
      record({ event: 'observed', arm, id, response, elapsedNs });
      return { id, category, target, requestSha256, expect, response, elapsedNs, ...scoreTransfer(projects[target], expect, response) };
    });
    return { arm, summary: split(targets, metrics, rows), rowsSha256: hash(json(rows)), rows };
  });
  const paired = split(targets, compare, results[0].rows, results[1].rows);
  if (options?.starters) paired.byType = byType(projects, results[0].rows, results[1].rows);
  const current = results[1].summary.combined;
  const goal = { gainedTwelveEdits: paired.combined.changes.net >= 12, noUnsafeProposals: current.wrongOrUnsafe === 0,
    noUnsolicited: current.unsolicited === 0, noCollateral: current.extraControls ? false : current.uncheckedChanges ? null : true };
  const result = { sources, arms: results, paired, goal, journalSha256: hash(events.join('')) };
  if (saved) for (const [field,value] of Object.entries(result))
    assert.deepEqual(value, saved[field], 'Recomputed transfer ' + field + ' differs');
  return result;
}

// The journal exclusively reserves this output before the first SDK call.
// A crash never permits an automatic retry. Keep the original files for audit.
export function writeTransfer(out, generate) {
  const journal = out + '.attempts.jsonl';
  assert.ok(!existsSync(out), 'Choose a new transfer report path');
  const fd = openSync(journal, 'wx', 0o600);
  try {
    const body = generate(line => { appendFileSync(fd, line); fsyncSync(fd); });
    assert.equal(sha(journal), body.journalSha256);
    const report = { ...body, reportSha256: hash(json(body)) };
    writeFileSync(out, json(report), { flag: 'wx', mode: 0o600, flush: true });
    return report;
  } finally { closeSync(fd); }
}

export function verifyTransfer(cases, saved, scenes, options) {
  const { reportSha256, ...body } = saved;
  assert.equal(hash(json(body)), reportSha256, 'Saved transfer report changed');
  const provenance = header(saved.revision, saved, options);
  // The one originally published Campaign report predates the starter protocol.
  // Bind both original bytes and original observer, never an arbitrary saved hash.
  if (!options?.starters && hash(json(saved)) === 'bfa7dcb8ae672be6c1e863f238b8ff3a9fe1c157a8c834db3353ceefcf4fef46') {
    provenance.evaluator = '355f1c9db6cad943bc693842a351dc6d823c1341baec059680f6460846e7f3e0';
  }
  const result = compareTransfer(cases, scenes ?? fixtures(options), null, saved, undefined, options);
  const rebuilt = { ...provenance, ...result, reportSha256 };
  assert.deepEqual(rebuilt, saved, 'Stored transfer evidence differs from independent replay');
  return rebuilt;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { positionals, values: { baseline, revision, verify, starters } } = parseArgs({ allowPositionals: true, options: {
    baseline: { type: 'string' }, revision: { type: 'string' }, verify: { type: 'boolean' }, starters: { type: 'boolean' },
  } });
  assert.ok(positionals.length === 2 && (verify ? !revision : baseline && revision),
    'Use FILE OUT [--starters] (--baseline ROOT --revision SHA | --verify [--baseline ROOT])');
  const [file, out] = positionals;
  const options = { starters };
  const cases = readTransfer(readFileSync(file), options);
  let report;
  if (verify) {
    if (baseline) checkBaseline(baseline, options);
    const saved = JSON.parse(readFileSync(out));
    report = verifyTransfer(cases, saved, undefined, options);
    if (existsSync(out + '.attempts.jsonl')) assert.equal(sha(out + '.attempts.jsonl'), report.journalSha256);
  } else {
    assert.ok(!existsSync(out) && !existsSync(out + '.attempts.jsonl'), 'Choose a fresh report and journal');
    const frozen = header(revision, undefined, options);
    const sdks = { baseline: await baselineSDK(baseline, options), candidate: openProject };
    const scenes = fixtures(options);
    report = writeTransfer(out, append => ({ ...frozen, ...compareTransfer(cases, scenes, sdks, null, append, options) }));
  }
  console.log(json({ arms: report.arms.map(({arm,summary}) => ({arm,summary})), paired: report.paired, goal: report.goal,
    ...(verify ? { observerSha256: report.evaluator, verifierSha256: evaluator } : {}) }));
}
