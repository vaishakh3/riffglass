import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareReports, pins } from '../benchmarks/second-bell/compare.mjs';
import { edits, refusal, shots } from '../benchmarks/second-bell/script.mjs';

const hash = s => createHash('sha256').update(s).digest('hex');
const json = data => JSON.stringify(data, null, 2) + '\n';
const sequence = (first, last) => Array.from({ length: last - first }, (_, i) => first + i);
const ranges = [null, [48, 72], [0, 24], [72, 96]];
const picture = id => ({ png: hash('png' + id), rgba: hash('pixels' + id) });
const all = sequence(0, 96);
const stable = drawn => ({ range: null, changed: 0, missed: [], spill: [], failedHits: [], unchangedRedraws: drawn.length });

// Synthetic receipts only. The inputs and source pins identify the frozen
// study, while every observed frame, cue, output and cache count is invented.
function fixture(side, { miss = false, drift = false } = {}) {
  const candidate = side === 'candidate';
  const models = 'Tidelands Packet Workshop Loft Tower Arch Tree Basalt Grass Summit'.split(' ');
  const assets = Object.fromEntries(models.map(name => [name, {
    fingerprint: hash(name), sha256: hash('file' + name), bytes: 100, parts: ['a'], triangles: 2,
  }]));
  const cues = [150, 60, 150, 300].map((tick, i) => ({
    frame: 12 + i * 24, samplePair: 24000 + 48000 * i, tick, event: 'main.rg#' + (i === 3 ? 'Arrived' : 'Toll'),
    sound: 'score.rg#' + ['BellEast', 'BellWest', 'BellEast', 'Landing'][i],
  }));
  const unchanged = { take: hash('take'), game: assets.Tidelands.fingerprint, eveningService: hash('evening' + side),
    soundtrack: hash('wav'), samplePairs: 192000, cues, assets };
  const states = pins.revisions.map((revision, i) => {
    const map = kind => Object.fromEntries(shots.map(s => [s, hash(kind + s + edits.slice(0, i).some(e => e.shot === s))]));
    return { revision, fingerprint: hash(side + i), constantsSha256: hash(JSON.stringify(unchanged)),
      changed: i ? [edits[i - 1].shot] : [], images: map('image'),
      cameraAndLight: { sha256: hash('scene' + i), shots: map('view'), changedFrames: i ? 24 : 0, changedRange: ranges[i] } };
  });
  const common = { node: 'v24.22.3', platform: 'linux', arch: 'x64', zlib: 'z' };
  const replay = { environment: { ...common, protocol: '2026-07-28', riffglass: 'version', tokenizer: 'js-tiktoken@1.0.21/o200k_base' },
    scripts: pins.scripts, inputs: pins.inputs, edits, refusal, unchanged,
    runs: ['english', 'file'].map(mode => ({ mode, states })) };
  function pass(fingerprint, frames, drawn, same = false, reusedDelivery = false) {
    const reusedFrames = frames.length - drawn.length, bridge = frames.length === 34;
    const key = hash(JSON.stringify([fingerprint, 320, 180, { backend: 'software' }, 1, 1, 0]));
    return { fingerprint, frames, range: bridge ? [102, 136] : [0, 96],
      sequence: 'build/_frames/' + key.slice(0, 24), frameDigest: hash(frames.map(f => f.png).join('')),
      sound: bridge ? hash('bridge') : unchanged.soundtrack,
      manifest: 'build/film/' + (bridge ? 'evening.bridge' : 'second-bell') + '.video.manifest.json',
      manifestSha256: hash('manifest' + fingerprint), renderMs: 1, drawn, redrawn: drawn.length, reusedFrames,
      sameRevision: same ? reusedFrames : 0, reusedFromRevision: same ? 0 : reusedFrames, reusedDelivery };
  }
  const revisions = states.map(({ revision, fingerprint }, i) => {
    const frames = all.map(n => {
      const edit = ranges.slice(1, i + 1).some(([a, b]) => n >= a && n < b);
      return picture(n + '/' + edit + (drift && n === 29 ? 'drift' : ''));
    });
    const drawn = candidate && i ? sequence(...ranges[i]) : all;
    if (miss && i === 1) drawn.push(29);
    const first = pass(fingerprint, frames, drawn);
    const repeat = { ...pass(fingerprint, frames, [], true, true), check: stable([]) };
    return { revision, request: edits[i - 1]?.request ?? null, first, repeat,
      ...(i && { check: { ...stable(drawn), range: ranges[i], changed: 24, unchangedRedraws: drawn.length - 24 } }) };
  });
  const final = revisions[3].first;
  const bridge = (drawn, warm) => pass(unchanged.eveningService, sequence(102, 136).map(picture), drawn, warm, warm);
  const cold = bridge(sequence(102, 136), false);
  const hits = candidate ? (miss ? 215 : 216) : 0;
  const movie = { ...pass(final.fingerprint, final.frames, [], true), check: stable([]) };
  const meter = { samplePeak: [0.2, 0.3], truePeak: [0.3, 0.4], clippedSamples: [0, 0], loudnessLufs: -17 };
  const delivery = {
    status: 'complete', reportSha256: hash(json(replay)), scriptSha256: pins.scriptSha256, protocolSha256: pins.protocolSha256,
    environment: { ...common, workers: 1, engine: pins[side], version: 'version', release: 'release', cpu: 'cpu',
      ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' },
    settings: { size: '320x180', spatial: 1, temporal: 1, pngOnly: true }, options: { clean: true, movie: true },
    renderer: 'software', rate: 24, frames: 96, samplePairs: 192000, take: unchanged.take, soundtrack: unchanged.soundtrack,
    revisions, evening: [cold, { ...bridge([], true), check: stable([]) }],
    probe: { frame: 84, donor: 36, staleHit: false, pass: pass(final.fingerprint, final.frames, [84], true, true), check: stable([84]) },
    clean: pass(final.fingerprint, final.frames, all), finalAgainstClean: stable(final.drawn), movie,
    failures: { missed: 0, spill: 0, failedHits: 0, staleProbe: 0 },
    edits: { frames: 288, redrawn: 288 - hits, reusedFrames: hits, reusedFromRevision: hits, sameRevision: 0,
      reusedDeliveries: 0, changed: 72, unchangedRedraws: 216 - hits },
    repeats: { frames: 384, redrawn: 0, reusedFrames: 384, reusedFromRevision: 0, sameRevision: 384, reusedDeliveries: 4 },
    verification: { target: 'SecondBell', output: 'build/film/second-bell.mp4', manifest: movie.manifest,
      files: 2, sha256: hash('encoded' + side), warnings: ['test warning'],
      video: { frames: 96, range: [0, 96], width: 320, height: 180, rate: '24', codec: 'h264', pixelFormat: 'yuv420p',
        color: 'bt709', rangeMode: 'limited' },
      comparison: { meanSSIM: 0.99, minSSIM: 0.97, worstSSIM: 21, psnrDb: 42, minPsnrDb: 35,
        worstPSNR: 30, digestInManifest: true, frameDigest: final.frameDigest },
      audio: { samples: 192000, comparedSamples: 192000, decodedSamples: 192512, containerSamples: 192000, channels: 2,
        rate: 48000, master: meter, decoded: meter, snrDb: 25 } },
  };
  return [json(replay), json(delivery)];
}

const baseline = fixture('original'), candidate = fixture('candidate');
function changed(update) {
  const [replay, delivery] = candidate.map(s => JSON.parse(s));
  update(delivery, replay);
  delivery.reportSha256 = hash(json(replay));
  return compareReports(...baseline, json(replay), json(delivery));
}

test('exact edit masks and source equivalence survive different encodes', () => {
  const report = compareReports(...baseline, ...candidate);
  assert.deepEqual(report.issues, []);
  assert.ok(report.passed);
  assert.equal(report.comparison.equalPng, 384);
  assert.equal(report.comparison.equalRgba, 384);
  assert.equal(report.original.prediction.actual, 0);
  assert.equal(report.candidate.prediction.actual, 216);
  assert.deepEqual(report.candidate.revisions.map(r => r.drawnRanges), [[[0, 96]], [[48, 72]], [[0, 24]], [[72, 96]]]);
  assert.equal(report.sameEncodedBytes, false);
  assert.equal(report.comparison.sameSchedule, true);
  assert.equal(report.comparison.sameInputs, true);
  const same = changed(d => { d.verification.sha256 = hash('encodedoriginal'); });
  assert.equal(same.sameEncodedBytes, true);
  assert.ok(same.passed);
  assert.deepEqual(report.candidate.proxy.warnings, ['test warning']);
  assert.deepEqual(report, compareReports(...baseline, ...candidate));
});

test('a correct redraw still misses the prediction, and a wrong skipped picture counts as a bad hit', () => {
  const missed = compareReports(...baseline, ...fixture('candidate', { miss: true }));
  assert.equal(missed.passed, false);
  assert.equal(missed.candidate.prediction.actual, 215);
  assert.equal(missed.comparison.equalRgba, 384);
  assert.deepEqual(missed.candidate.revisions[1].drawnRanges, [[29, 30], [48, 72]]);
  const wrong = compareReports(...baseline, ...fixture('candidate', { drift: true }));
  assert.equal(wrong.passed, false);
  assert.equal(wrong.comparison.equalPng, 380);
  assert.equal(wrong.comparison.wrongHits, 3);
  assert.deepEqual(wrong.comparison.revisions[1].wrongHits, [29]);
});

test('rejects malformed, stale, partial and copied evidence even with matching summary counts', () => {
  for (const mutate of [
    d => { d.status = 'failed'; },
    d => { delete d.clean; },
    d => { d.options.movie = false; },
    d => { d.environment.engine = pins.original; },
    d => { d.revisions[0].first.drawn[2] = 0; },
    d => { d.revisions[1].first.frames[0].png = hash('drift'); },
    d => { d.revisions[2].first.frames[29].rgba = hash('drift'); },
    d => { d.revisions[3].first.sameRevision++; },
    d => { d.revisions[0].repeat.sound = hash('wrong mix'); },
    d => { d.probe.pass.drawn = [85]; },
    d => { d.evening[1].frames[1].rgba = hash('wrong bridge'); },
    d => { d.clean.frames.pop(); },
    d => { d.verification.comparison.frameDigest = hash('different movie'); },
    d => { d.verification.audio.comparedSamples--; },
    d => { delete d.verification.warnings; },
    d => { d.failures.spill++; },
    d => { d.revisions[1].check.changed--; },
    d => { d.edits.unchangedRedraws++; },
    (d, r) => { r.unchanged.take = hash('other take'); },
    (d, r) => { r.inputs['main.rg'] = hash('other script'); },
    (d, r) => { for (const run of r.runs) run.states[0].cameraAndLight.sha256 = hash('other view'); },
  ]) assert.equal(changed(mutate).passed, false, String(mutate));
  assert.equal(compareReports(...baseline, candidate[0].trim(), candidate[1]).passed, false);
  assert.equal(compareReports(...baseline, 'bad JSON', '{}').passed, false);
  assert.equal(compareReports(...baseline).passed, false);
});

test('a partial runner failure preserves available evidence without certifying the pair', () => {
  const report = changed(d => {
    d.status = 'failed';
    d.error = 'stopped';
    delete d.verification;
  });
  assert.equal(report.passed, false);
  assert.equal(report.candidate.status, 'failed');
  assert.equal(report.candidate.recorded.verified, false);
  assert.equal(report.candidate.revisions.length, 4);
  assert.equal(report.candidate.prediction.actual, 216);
  assert.equal(report.comparison, undefined);
});

test('CLI accepts a mixture of directories and files and reports missing evidence on stdout', t => {
  const root = mkdtempSync(join(tmpdir(), 'bell-receipts-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = [...baseline, ...candidate].map((s, i) => {
    const path = join(root, i ? i + '.json' : 'report.json');
    writeFileSync(path, s);
    return i ? path : root;
  });
  const script = fileURLToPath(new URL('../benchmarks/second-bell/compare.mjs', import.meta.url));
  const run = () => spawnSync(process.execPath, [script, ...files], { encoding: 'utf8' });
  const good = run();
  assert.equal(good.status, 0, good.stderr);
  assert.ok(JSON.parse(good.stdout).passed);
  files[2] += '.absent';
  const bad = run();
  assert.equal(bad.status, 1);
  assert.equal(JSON.parse(bad.stdout).passed, false);
});
