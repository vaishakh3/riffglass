// Run only against trusted, pinned source archives. See PROTOCOL.md.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { cpus, loadavg, release } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';

const script = fileURLToPath(import.meta.url);
const fixture = new URL('../../docs/benchmarks/preview-control/results.json', import.meta.url);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const map = (names, fn) => Object.fromEntries(names.map(name => [name, fn(name)]));
const names = ['glaze', 'posts'];
const modes = ['retained', 'disposable'];
const arms = ['base', 'memo'];
const phases = ['first', 'second', 'third', 'reverse', 'restore'];
const examples = {
  glaze: ['docs/examples/workshop', '#b64720', '#61a039', '#f2be75'],
  posts: ['templates/asset', 12, 4, 9],
};
const baseline = '5c6d569a90a818efa8b0c2f8abe357f66d0fa98a';
export const pinned = {
  shared: 'd8110a0ad13923fe97105d1a3747a0f2a5da32e8a9b7d1c85bd5bd9ea7f8912c',
  base: '32ccc66530b8df0682c477ed9c1d40f62eeaf8ea4d054dba52050300d599db82',
  memo: 'bc05159dfccbfb95d142c166348ed4f1de2e8189fd2e634993cff9fd828a69ed',
  reference: 'd40810fe1f5f94684a9dc6702c09706073378f6742348b2f1acbe66fc3fb2ad7',
};

function sources(root) {
  const files = ['package.json', 'package-lock.json'];
  for (const dir of ['src', 'kernels', 'templates/asset', 'docs/examples/workshop']) {
    for (const path of readdirSync(join(root, dir), { recursive: true })) {
      const file = join(dir, path), stat = lstatSync(join(root, file));
      if (stat.isDirectory()) continue;
      assert.ok(stat.isFile(), file);
      files.push(file);
    }
  }
  const { 'src/control-preview.mjs': preview, ...shared } =
    map(files.sort(), file => digest(readFileSync(join(root, file))));
  return { preview, shared: digest(JSON.stringify(shared)) };
}

// Two orders of the SDKs × two target orders × two session orders.
export const schedule = Array.from({ length: 8 }, (_, i) => ({
  order: 'ABBABAAB'[i] === 'A' ? arms : arms.toReversed(),
  targets: i >= 2 && i < 6 ? names.toReversed() : names,
  sessions: (i < 4) === (i % 2 === 0) ? modes : modes.toReversed(),
}));

export function edits(name, reference) {
  const [, a, b, c] = examples[name];
  return map(phases, phase => ({
    value: ({ first: a, second: b, third: c, reverse: c, restore: a })[phase],
    views: phase === 'reverse' ? reference.order.toReversed() : [...reference.order],
  }));
}

// Don't let JSON conflate missing, undefined and null fields, or 0 and -0.
export function signature(value) {
  function encode(v) {
    if (v === undefined) return ['undefined'];
    if (Object.is(v, -0)) return ['-0'];
    if (typeof v === 'number') assert.ok(Number.isFinite(v));
    if (Array.isArray(v)) return ['array', ...v.map(encode)];
    if (v && typeof v === 'object') return ['object', ...Object.keys(v).sort().map(k => [k, encode(v[k])])];
    return v;
  }
  return digest(JSON.stringify(encode(value)));
}

// Independently read Riffglass's unfiltered 8-bit RGBA sheets.
function decode({ png, report: { width, height, sha256 } }) {
  assert.equal(digest(png), sha256);
  const bytes = Buffer.from(png), chunks = [];
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20), ...bytes.subarray(24, 29)],
    [width, height, 8, 6, 0, 0, 0]);
  for (let at = 8, size; at < bytes.length; at += size + 12) {
    size = bytes.readUInt32BE(at);
    if (bytes.toString('ascii', at + 4, at + 8) === 'IDAT') chunks.push(bytes.subarray(at + 8, at + 8 + size));
  }
  const stride = 1 + 4 * width, size = stride * height;
  const rgba = inflateSync(Buffer.concat(chunks), { maxOutputLength: size });
  assert.equal(rgba.length, size);
  for (let y = 0; y < height; y++) assert.equal(rgba[y * stride], 0);
  return (x, y) => rgba.readUInt32BE(y * stride + 1 + x * 4);
}

export function evidence({ inspection, comparison, ...proposal }, edit, reference) {
  const { value, views } = edit;
  const { saved, changedPixels } = comparison;
  assert.match(proposal.revision, /^[a-f0-9]{64}$/);
  assert.deepEqual(proposal, { ...reference.proposal, value, after: JSON.stringify(value), revision: proposal.revision });
  const layout = ({ report }) => {
    assert.equal(report.target, proposal.target);
    assert.equal(report.type, 'Mesh');
    assert.match(report.fingerprint, /^[a-f0-9]{64}$/);
    assert.deepEqual(report.tile, { width: 80, height: 80 });
    assert.deepEqual(report.tiles.map(t => t.view), views);
    return report.tiles.map(({ x, y }) => [x, y]);
  };
  const tiles = layout(inspection);
  assert.deepEqual(layout(saved), tiles);
  assert.notEqual(inspection.report.fingerprint, saved.report.fingerprint);
  const a = decode(inspection), b = decode(saved);
  const pixels = tiles.map(([x, y]) => {
    let n = 0;
    for (let i = x; i < x + 80; i++) for (let j = y; j < y + 80; j++) if (a(i, j) !== b(i, j)) n++;
    return n;
  });
  assert.deepEqual(pixels, changedPixels);
  assert.ok(pixels.some(Boolean));
  const draft = inspection.report.sha256, original = saved.report.sha256;
  if (value === reference.proposal.value) {
    assert.deepEqual(proposal, reference.proposal);
    assert.equal(draft, reference.draft);
    assert.deepEqual(pixels, reference.pixels);
  }
  if (views[0] === reference.order[0]) assert.equal(original, reference.saved);
  return { draft, saved: original, pixels, revision: proposal.revision, proposal: signature(proposal),
    draftReport: signature(inspection.report), savedReport: signature(saved.report) };
}

export function verifySeries({ first, second, third, reverse, restore }) {
  assert.deepEqual(first, restore);
  for (const key of ['revision', 'draft', 'draftReport']) {
    assert.equal(new Set([first[key], second[key], third[key]]).size, 3);
  }
  for (const key of ['saved', 'savedReport']) {
    assert.equal(first[key], second[key]);
    assert.equal(first[key], third[key]);
    assert.notEqual(first[key], reverse[key]);
  }
  assert.equal(third.proposal, reverse.proposal);
  assert.deepEqual(third.pixels.toReversed(), reverse.pixels);
}

function measure(run, row, field) {
  const cpu = process.cpuUsage(), start = performance.now();
  const result = run();
  const elapsedMs = performance.now() - start, { user, system } = process.cpuUsage(cpu);
  row[field] = { elapsedMs, cpuMs: (user + system) / 1000 };
  return result;
}

function memory() {
  global.gc();
  const { heapUsed, arrayBuffers, rss } = process.memoryUsage();
  return { heapUsed, arrayBuffers, rss };
}

function series(open, mode, name, reference) {
  const before = memory(), checks = {}, requests = edits(name, reference);
  const { target, id } = reference.proposal;
  let handle;
  const rows = map(phases, phase => {
    const row = {}, edit = requests[phase];
    if (!handle) handle = measure(() => {
      const project = open();
      return { project, sheetRevision: project.controlSheet(target).sheetRevision };
    }, row, 'setup');
    const input = { sheetRevision: handle.sheetRevision, selection: [id, edit.value] };
    const options = { compare: true, size: '80x80', views: [...edit.views] };
    const result = measure(() => handle.project.previewControl(target, input, options), row, 'preview');
    checks[phase] = evidence(result, edit, reference);
    // Simulate callers reusing returned buffers and annotating their own reports.
    result.comparison.saved.png.fill(0);
    result.comparison.saved.report.tiles[0].view = 'changed-by-caller';
    if (mode === 'disposable') handle = undefined;
    return row;
  });
  verifySeries(checks);
  const live = memory();
  if (mode === 'retained') assert.equal(typeof handle.project.previewControl, 'function');
  handle = undefined;
  return { checks, sample: { rows, before, live, released: memory() } };
}

async function child(root, block) {
  assert.equal(process.permission.has('fs.write'), false);
  const { openProject } = await import(pathToFileURL(join(root, 'src/api.mjs')));
  const references = JSON.parse(readFileSync(fixture, 'utf8')).results;
  const { targets, sessions } = schedule[block], proof = {};
  const samples = map(targets, name => map(sessions, mode => {
    const reference = references.find(r => r.name === name);
    const { checks, sample } = series(() => openProject(join(root, examples[name][0])), mode, name, reference);
    proof[name] ??= checks;
    assert.deepEqual(checks, proof[name]);
    return sample;
  }));
  console.log(JSON.stringify({ samples, proof, digest: signature(proof), peakKiB: process.resourceUsage().maxRSS }));
}

function stats(values) {
  assert.ok(values.length === 8 && values.every(Number.isFinite));
  const sorted = values.toSorted((a, b) => a - b);
  return { median: (sorted[3] + sorted[4]) / 2, range: [sorted[0], sorted[7]] };
}

function paired(blocks, fn) {
  const base = blocks.map(b => fn(b.base)), memo = blocks.map(b => fn(b.memo));
  assert.ok([...base, ...memo].every(n => Number.isFinite(n) && n > 0));
  const ratios = base.map((v, i) => memo[i] / v);
  const sorted = ratios.toSorted((a, b) => a - b);
  return { base: stats(base).median, memo: stats(memo).median, ...stats(ratios),
    wins: ratios.filter(n => n < 1).length, ties: ratios.filter(n => n === 1).length,
    omitOneRange: sorted.slice(3, 5) };
}

function time(rows, mode, phase, metric) {
  const indexes = { same: ['second', 'third'], session: phases, setup: phases }[phase] ?? [phase];
  return indexes.reduce((sum, p) => {
    const { setup, preview } = rows[p];
    assert.equal(Boolean(setup), mode === 'disposable' || p === 'first');
    assert.ok(Number.isFinite(preview[metric]) && preview[metric] > 0);
    if (setup) assert.ok(Number.isFinite(setup[metric]) && setup[metric] > 0);
    if (phase !== 'session' && phase !== 'setup') return sum + preview[metric];
    return sum + (setup?.[metric] ?? 0) + (phase === 'session' ? preview[metric] : 0);
  }, 0);
}

export function summarize(blocks) {
  assert.equal(blocks.length, schedule.length);
  blocks.forEach((block, i) => assert.deepEqual(Object.keys(block), schedule[i].order));
  const timings = map(names, name => map(modes, mode =>
    map(['cpuMs', 'elapsedMs'], metric => map(['setup', 'first', 'same', 'reverse', 'restore', 'session'], phase =>
      paired(blocks, data => time(data.samples[name][mode].rows, mode, phase, metric))))));
  const growth = fn => stats(blocks.map(b => fn(b.memo) - fn(b.base)));
  const memoryBytes = map(names, name => map(modes, mode =>
    map(['heapUsed', 'arrayBuffers', 'rss'], metric => map(['live', 'released'], step => growth(data => {
      const row = data.samples[name][mode];
      return row[step][metric] - row.before[metric];
    })))));
  const peakKiB = { ...map(arms, arm => Math.max(...blocks.map(b => b[arm].peakKiB))),
    pairedIncrease: growth(data => data.peakKiB) };
  const same = names.map(n => timings[n].retained.cpuMs.same);
  const gates = {
    gain: same.some(r => r.median <= 0.85 && r.wins >= 6),
    same: same.every(r => r.median <= 1.05),
    session: names.every(n => modes.every(m => timings[n][m].cpuMs.session.median <= 1.10)),
    peak: peakKiB.pairedIncrease.median <= 16 * 1024,
  };
  return { timings, memoryBytes, peakKiB, gates, passed: Object.values(gates).every(Boolean) };
}

export function reconcile({ blocks, proof }) {
  assert.deepEqual(Object.keys(proof).sort(), names);
  const reference = JSON.parse(readFileSync(fixture, 'utf8')).results;
  for (const name of names) {
    const row = reference.find(r => r.name === name);
    verifySeries(proof[name]);
    const { first } = proof[name];
    assert.equal(first.proposal, signature(row.proposal));
    assert.equal(first.revision, row.proposal.revision);
    assert.equal(first.saved, row.saved);
    assert.equal(first.draft, row.draft);
    assert.deepEqual(first.pixels, row.pixels);
  }
  const expected = signature(proof);
  for (const block of blocks) for (const arm of arms) assert.equal(block[arm].digest, expected);
  return summarize(blocks);
}

function inputs(roots) {
  const { shared, preview: base } = sources(roots.base);
  const other = sources(roots.memo);
  assert.equal(shared, other.shared);
  const proof = { shared, base, memo: other.preview, reference: digest(readFileSync(fixture)) };
  assert.deepEqual(proof, pinned);
  return { baseline, ...proof, runner: digest(readFileSync(script)) };
}

function main(args) {
  if (args[0] === '--verify') {
    assert.equal(args.length, 2);
    const result = JSON.parse(readFileSync(args[1], 'utf8'));
    assert.deepEqual(result.inputs, { baseline, ...pinned, runner: digest(readFileSync(script)) });
    assert.deepEqual(result.schedule, schedule);
    assert.equal(digest(readFileSync(fixture)), pinned.reference);
    assert.deepEqual(result.summary, reconcile(result));
    return console.log(JSON.stringify(result.summary.gates));
  }
  const dry = args[0] === '--check-inputs';
  if (dry) args.shift();
  assert.equal(args.length, dry ? 2 : 3, 'Supply BASE MEMO OUTPUT.json or --check-inputs BASE MEMO.');
  const [base, memo, out] = args, roots = { base: resolve(base), memo: resolve(memo) };
  const affinity = readFileSync('/proc/self/status', 'utf8').match(/^Cpus_allowed_list:\s*(.+)$/m)[1];
  assert.match(affinity, /^\d+$/, 'Pin one logical CPU with taskset.');
  const flags = ['--max-old-space-size=128', '--max-semi-space-size=4', '--v8-pool-size=1',
    '--expose-gc', '--permission', '--allow-fs-read=*'];
  const env = { NODE_OPTIONS: '', NODE_DISABLE_COMPILE_CACHE: '1',
    OMP_NUM_THREADS: '1', OPENBLAS_NUM_THREADS: '1', MKL_NUM_THREADS: '1', LP_NUM_THREADS: '1' };
  const host = { node: process.version, v8: process.versions.v8, arch: process.arch, release: release(),
    cpu: cpus()[Number(affinity)]?.model, affinity, flags, env };
  const header = { inputs: inputs(roots), host, schedule };
  if (dry) return console.log(JSON.stringify(header, null, 2));

  assert.ok(!existsSync(out), 'Use a fresh output file.');
  const journal = out + '.jsonl';
  writeFileSync(journal, JSON.stringify(header) + '\n', { flag: 'wx' });
  const record = event => appendFileSync(journal, JSON.stringify(event) + '\n');
  const result = { ...header, load: [loadavg()], proof: null, blocks: [] };
  try {
    for (const [block, { order }] of schedule.entries()) {
      result.blocks.push(map(order, arm => {
        record({ block, arm, start: new Date() });
        const child = spawnSync(process.execPath, [...flags, script, '--child', roots[arm], String(block)],
          { encoding: 'utf8', env: { ...process.env, ...env } });
        assert.equal(child.status, 0, child.stderr || String(child.error ?? child.signal));
        const { proof, ...sample } = JSON.parse(child.stdout);
        record({ block, arm, end: new Date(), sample, proof });
        result.proof ??= proof;
        assert.deepEqual(proof, result.proof);
        return sample;
      }));
      result.load.push(loadavg());
    }
    assert.deepEqual(inputs(roots), header.inputs);
    result.summary = reconcile(result);
    writeFileSync(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    record({ complete: true, sha256: digest(readFileSync(out)) });
    console.log(JSON.stringify(result.summary.gates));
  } catch (err) {
    record({ failure: err.message });
    throw err;
  }
}

if (process.argv[1] === script) {
  if (process.argv[2] === '--child') await child(...process.argv.slice(3));
  else main(process.argv.slice(2));
}
