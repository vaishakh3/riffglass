import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { engines, extra, filename, flags, harness, passes, prior, readings, revision, routes, schedule, sha, trialReference, warmups } from './plan.mjs';

const gm = xs => Math.exp(xs.reduce((sum, x) => sum + Math.log(x), 0) / xs.length);
const median = values => {
  const xs = values.toSorted((a, b) => a - b);
  return (xs[Math.floor((xs.length - 1) / 2)] + xs[Math.floor(xs.length / 2)]) / 2;
};
const keys = (item, spec) => assert.deepEqual(Object.keys(item).sort(), spec.split(' ').sort());
const hash = text => assert.match(text, /^[0-9a-f]{64}$/);
const positive = x => assert.ok(Number.isFinite(x) && x > 0);
const count = x => assert.ok(Number.isSafeInteger(x) && x >= 0);
const measures = ['cpuMs', 'p95Ms', 'elapsedMs', 'positiveHeapBytesPerTick'];

function trial(t, ticks, final) {
  keys(t, 'samples finalState cpuMs elapsedMs positiveHeapBytesPerTick heapDrops');
  assert.equal(t.finalState, final);
  const { cpuMs, elapsedMs, positiveHeapBytesPerTick, heapDrops, samples } = t;
  assert.ok(Array.isArray(samples) && samples.length === ticks);
  count(heapDrops);
  assert.ok(heapDrops <= ticks);
  for (const x of [cpuMs, elapsedMs, positiveHeapBytesPerTick, ...samples]) positive(x);
  assert.ok(samples.reduce((a, b) => a + b, 0) <= elapsedMs + 0.0001);
  const sorted = samples.toSorted((a, b) => a - b);
  return { cpuMs, elapsedMs, positiveHeapBytesPerTick, heapDrops,
    p95Ms: sorted[Math.ceil(ticks * 0.95) - 1], medianMs: median(sorted), maximumMs: sorted.at(-1) };
}

function processValues(trials) {
  return Object.fromEntries(measures.map(m => [m, gm(trials.map(t => t[m]))]));
}

function checkPictures(p, ticks) {
  keys(p, 'frames objects digest');
  hash(p.digest);
  count(p.objects);
  assert.equal(p.frames, ticks + 1);
  assert.ok(p.objects >= p.frames && p.objects <= p.frames * 256);
}

function checkedProof(p, route, arm, final) {
  keys(p, 'recorded pictures ordinary oldDigest fallback packageSize');
  keys(p.recorded, 'checkpointHash take replay final');
  const { checkpointHash, take, replay, final: checkpoint } = p.recorded;
  assert.match(checkpointHash, /^trajectory\/[123]$/);
  for (const h of [take, replay, checkpoint, p.oldDigest, p.packageSize.digest]) hash(h);
  assert.equal(p.oldDigest, arm.player.digest, 'Unmarked plan differs');
  checkPictures(p.pictures, route.ticks);
  if (route.id === 'trial') {
    assert.deepEqual({ finalState: final, take, replay, checkpoint, pictures: p.pictures.digest }, trialReference);
  }
  for (const playback of [p.ordinary, p.fallback]) {
    keys(playback, 'pictures finalState');
    checkPictures(playback.pictures, route.ticks);
    assert.equal(playback.finalState, final, 'Player terminal state changed');
  }
  assert.deepEqual(p.fallback, p.ordinary, 'Old unmarked player declarations changed behavior');
  keys(p.packageSize, 'bytes gzip digest');
  for (const length of [p.packageSize.bytes, p.packageSize.gzip]) { count(length); positive(length); }
}

function checkArm(arm, key) {
  assert.equal(arm.source, engines[key].core);
  assert.equal(arm.compiler, engines[key].compiler);
  hash(arm.version);
  for (const plan of [arm.full, arm.player]) {
    keys(plan, 'bytes digest compact interaction');
    hash(plan.digest);
    for (const n of [plan.bytes, plan.compact, plan.interaction]) count(n);
    positive(plan.bytes);
    if (key === 'A') assert.equal(plan.compact + plan.interaction, 0);
  }
  if (key === 'D') positive(arm.full.compact);
}

function compareProof(arms) {
  const { A, D } = arms;
  assert.notEqual(A.version, D.version);
  for (const type of ['full', 'player']) {
    assert.equal(D[type].digest, A[type].digest, 'Executable plans changed');
    assert.equal(D[type].bytes, A[type].bytes + 13 * (D[type].compact + D[type].interaction));
  }
  for (const field of ['recorded', 'pictures', 'ordinary', 'fallback', 'oldDigest']) {
    assert.deepEqual(A.proof[field], D.proof[field], 'Mismatch in ' + field);
  }
}

function comparison(pairs, metric) {
  const ratios = pairs.map(p => p.D[metric] / p.A[metric]);
  const byOrder = order => gm(ratios.filter((_, i) => pairs[i].order === order));
  const lower = ratios.filter(x => x < 1).length, higher = ratios.filter(x => x > 1).length;
  const ratio = gm(ratios), AD = byOrder('AD'), DA = byOrder('DA');
  const result = { A: gm(pairs.map(p => p.A[metric])), D: gm(pairs.map(p => p.D[metric])),
    ratio, AD, DA, lower, higher, ratios };
  if (metric === 'cpuMs') result.win = ratio <= 0.90 && lower >= 5 && AD < 1 && DA < 1;
  if (metric === 'p95Ms') {
    result.spikes = pairs.filter((p, i) => ratios[i] >= 1.25 && p.D.p95Ms - p.A.p95Ms >= 0.5).map(p => p.pass);
  }
  return result;
}

export function decide(rows) {
  const wins = [], vetoes = [], concerns = [];
  if (engines.D.bytes - engines.A.bytes > 4500) vetoes.push('source');
  for (const route of routes) {
    const { id, section, game } = route;
    const { cpuMs, p95Ms, arms } = rows[id];
    if (section === 'alternate' && cpuMs.win) wins.push(id);
    for (const [name, m] of Object.entries({ cpuMs, p95Ms })) {
      const label = id + '/' + name;
      if (m.ratio > 1.05 && m.higher >= 5) vetoes.push(label);
      else if (m.ratio > 1.05) concerns.push(label);
      if (m.AD > 1.10 || m.DA > 1.10) concerns.push(label + '/order');
    }
    if (p95Ms.spikes.length >= 3) vetoes.push(id + '/spikes');
    else if (p95Ms.spikes.length >= (game === 'Tidemark' ? 1 : 2)) concerns.push(id + '/spikes');
    for (const [field, budget] of [['bytes', 16384], ['gzip', 4096]]) {
      const a = arms.A.proof.packageSize[field], d = arms.D.proof.packageSize[field];
      if (d - a > budget || d * 100 > a * 102) vetoes.push(id + '/' + field);
    }
  }
  if (wins.length < 3) concerns.push('fewer than three alternate CPU wins');
  return { status: vetoes.length ? 'no-go' : concerns.length ? 'inconclusive' : 'confirm', wins, vetoes, concerns };
}

function aggregate(route, entries) {
  const arms = {}, pairs = [];
  const final = entries[0].warm[0].finalState;
  hash(final);
  for (const key of ['A', 'D']) {
    const trials = [];
    for (const row of entries.filter(x => x.job.key === key)) {
      const { job, source, compiler, version, full, player } = row;
      const head = { source, compiler, version, full, player };
      checkArm(head, key);
      if (job.pass === 1) {
        checkedProof(row.proof, route, head, final);
        arms[key] = { ...head, proof: row.proof };
      } else {
        const { proof, ...first } = arms[key];
        assert.deepEqual(head, first, 'Build changed across passes');
      }
      assert.ok(Array.isArray(row.warm) && row.warm.length === warmups);
      assert.ok(Array.isArray(row.measured) && row.measured.length === readings);
      for (const entry of row.warm) trial(entry, route.ticks, final);
      const measured = row.measured.map(t => trial(t, route.ticks, final));
      trials.push(...measured);
      const pair = pairs[job.pass - 1] ??= { pass: job.pass, order: job.pair };
      pair[key] = processValues(measured);
    }
    arms[key].details = {
      medianRouteCpuMs: median(trials.map(t => t.cpuMs)), medianStepMs: median(trials.map(t => t.medianMs)),
      medianP95Ms: median(trials.map(t => t.p95Ms)), maximumStepMs: Math.max(...trials.map(t => t.maximumMs)),
      heapDrops: trials.reduce((n, t) => n + t.heapDrops, 0),
    };
  }
  compareProof(arms);
  assert.equal(pairs.length, passes);
  const result = { route, finalState: final, arms, pairs };
  for (const m of measures) result[m] = comparison(pairs, m);
  return result;
}

export function summarize(directory) {
  const frozen = harness(), jobs = schedule();
  const files = readdirSync(directory).filter(file => file !== 'summary.json').sort();
  assert.deepEqual(files, jobs.map(filename), 'Include all fresh processes, with no partial or extra records');
  const records = [], checksums = {};
  let host;
  for (const job of jobs) {
    const file = filename(job), data = readFileSync(join(directory, file));
    const envelope = JSON.parse(gunzipSync(data, { maxOutputLength: 4 * 1024 * 1024 }));
    keys(envelope, 'record sha256');
    const r = envelope.record;
    assert.equal(envelope.sha256, sha(JSON.stringify(r)), 'Damaged record ' + file);
    checksums[file] = sha(data);
    keys(r, 'format harness job pid host route source compiler version full player warm measured' + (job.pass === 1 ? ' proof' : ''));
    assert.equal(r.format, 'riffglass.game-confirmation/1');
    assert.equal(r.harness, frozen);
    assert.deepEqual(r.job, job);
    count(r.pid);
    positive(r.pid);
    assert.deepEqual(r.route, routes.find(route => route.id === job.id));
    host ??= r.host;
    assert.deepEqual(r.host, host);
    records.push(r);
  }
  keys(host, 'node v8 cpu platform arch affinity flags timer');
  assert.match(host.affinity, /^\d+$/);
  assert.deepEqual(host.flags, flags);
  assert.equal(host.timer, 'threadCpuUsage');
  assert.equal(host.platform, 'linux');
  for (const field of ['cpu', 'node', 'v8', 'arch']) assert.ok(typeof host[field] === 'string' && host[field]);
  const rows = {};
  for (const route of routes) rows[route.id] = aggregate(route, records.filter(row => row.job.id === route.id));
  assert.equal(rows.coast.arms.A.version, rows.trial.arms.A.version);
  assert.equal(rows.coast.arms.D.version, rows.trial.arms.D.version);
  return { format: 'riffglass.game-confirmation-summary/1', revision, prior, harness: frozen, engines, extra,
    host, warmups, readings, passes, checksums, routes: rows, decision: decide(rows) };
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  assert.equal(process.argv.length, 3, 'Use summary.mjs DIRECTORY');
  console.log(JSON.stringify(summarize(process.argv[2]), null, 2));
}
