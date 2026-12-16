// Read four report.json files only. No game, renderer, media tools or timings.
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual as equal } from 'node:util';
import { edits, refusal, shots } from './script.mjs';

// Frozen from sources, independently of the receipts. The replay, scripts
// and four successive main.rg texts use 2c3c99d. The delivery uses 7d71341.
// Both engineDigest('Video') values use 2c3c99d, with only shot-cache.mjs
// from f780b6e in the candidate, per REUSE.md.
export const pins = {
  scripts: {
    'README.md': 'dbf664a30d1de0c3fd71fcb5c44762ed857e04ac59fb058cc9b54246ae37f0bc',
    'run.mjs': '35722fc56075184eb0d8889349a5637cc6cdf93fe67ea70a8d30b33b35dca3b2',
    'script.mjs': '75faa2d310c0816dbe44f35e9542f0c231eec13badd4d84eb0ae6383cabf08ee',
    'evidence.mjs': '63a7a95197b8275bfe39b9d6515d7c45ffc801e1063f9b9bbc800cfbacb57f8e',
    '../../docs/examples/tidelands/create-cut.mjs': '4cec3409c4bbb18d90841b22cfcb892411a6bd077e33e4135f95a7ecc461b5a3',
    '../../docs/examples/tidelands/second-bell.rg': '43a6f26c114272f7aab3194e89d019936469b48f5634ad7cd8637649081ed8f4'
  },
  inputs: {
    'riffglass.json': 'eeec5f00859ed3232aa123f367e34ecc29e01ce57a82d119d3ee7082987a3b39',
    'riffglass.lock.json': 'e13239512020e06fc338d0de7b243ff470114b5828c8bc94557568197ede710b',
    'route.json': 'd8b0e353301bc67377c894a59c47ef9d2950071ed225d6b0f0bddac7f884b9b8',
    'main.rg': 'aa5bbf0dcef12680e4e45b37e636114b7f6c59a16ea57bf812038b50d1fab42f',
    'ferry.rg': '5978b08601515fc32f7452dbe067b664826240dde3e425249b5c6bbbdfbbafcb',
    'headland.rg': 'b5cddf41f8a9458ab93264803f0bb6797a86509248c180b2b9ba7de96c226a7b',
    'inlet.rg': '1d1fda97c87f1f188f9d5c8bff59ac89f4dde49e80ac1de2c21b40b2c2a53f36',
    'score.rg': '59174f79b9d41301d109110387610948a351b498b2d2945cc814ce53673a8184',
    'signals.rg': '69511d4db520adc849da3bd1538f77b2186f113bd3e18e30d5fb0d10bc89a008',
    'wharf.rg': 'b389bec66077e83643eb2eed4337b479bea0a8c7077f417baa8e407f090a3012'
  },
  revisions: [
    'aa5bbf0dcef12680e4e45b37e636114b7f6c59a16ea57bf812038b50d1fab42f',
    '32da2bda00eef0f1fa9ddcc1d59c3ce0afe8db90ad6b884df9d80da92fb9dac9',
    '839798fc6373536ebd24c7a5caecdf42f5caa31874a066b342b9a384070e306e',
    'f2c60f77f3ef91216ae25403fc5f93006391cc0ffa85d84f64a36d4ab9a709b5'
  ],
  scriptSha256: 'fc4bbf277422c9d93487c7f90396c1bb5dd81282a88532ab0bb945694483ff3d',
  protocolSha256: '3d162a5e9f0244cc0a6bed2597962e64030c9d729e38fdab24766c6c46571181',
  original: 'ab619688adbab5d94db0fc5d1229c73c4ae956741396fe1170ead92f04bf6074',
  candidate: '00d24a4423b9b38a4069e8eea7a9c2a56177d1cca4982bad966933d3c05e1a3b'
};

const sha = data => createHash('sha256').update(data).digest('hex');
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const integer = value => Number.isSafeInteger(value) && value >= 0;
const text = value => typeof value === 'string' && value.trim().length > 0;
const list = (value, n) => Array.isArray(value) && value.length === n;
const indices = ([first, last]) => Array.from({ length: last - first }, (_, i) => first + i);
const full = [0, 96], changes = [null, [48, 72], [0, 24], [72, 96]];
const models = ['Packet', 'Workshop', 'Loft', 'Tower', 'Arch', 'Tree', 'Basalt', 'Grass', 'Summit'];
const counts = ['redrawn', 'reusedFrames', 'reusedFromRevision', 'sameRevision'];

function ranges(values) {
  const output = [];
  for (const i of values.toSorted((a, b) => a - b)) {
    if (output.at(-1)?.[1] === i) output.at(-1)[1]++;
    else output.push([i, i + 1]);
  }
  return output;
}

function totals(passes) {
  const sum = fn => passes.reduce((n, pass) => n + fn(pass), 0);
  return { frames: sum(p => p.frames.length), ...Object.fromEntries(counts.map(key => [key, sum(p => p[key])])),
    reusedDeliveries: sum(p => Number(p.reusedDelivery)) };
}

// Check both hashes even on skipped frames. DELIVERY.md defines "spill"
// with PNGs only. Test the decoded pixels independently in addition.
function delta(a, b, range = null) {
  const drawn = new Set(b.drawn);
  const missed = [], spill = [], failedHits = [], rgbaSpill = [], skippedChanges = [];
  let changed = 0, unchangedRedraws = 0;
  for (const [k, i] of indices(b.range).entries()) {
    const targeted = range && range[0] <= i && i < range[1];
    const visible = a.frames[k].rgba !== b.frames[k].rgba;
    const bytes = a.frames[k].png !== b.frames[k].png;
    if (visible) changed++;
    if (targeted && !visible) missed.push(i);
    if (!targeted && bytes) spill.push(i);
    if (!targeted && visible) rgbaSpill.push(i);
    if (!targeted && drawn.has(i)) unchangedRedraws++;
    if (!drawn.has(i) && targeted) skippedChanges.push(i);
    if (!drawn.has(i) && (targeted ? !visible : bytes)) failedHits.push(i);
  }
  return { check: { range, changed, missed, spill, failedHits, unchangedRedraws }, rgbaSpill, skippedChanges };
}

function authoring(report, check) {
  const { runs, inputs, scripts, unchanged: fixed, environment } = report;
  check(equal(scripts, pins.scripts) && equal(inputs, pins.inputs), 'pinned replay sources');
  check(equal(report.edits, edits) && report.refusal === refusal, 'edit script');
  check(environment.node === 'v24.22.3' && environment.protocol === '2026-07-28' &&
    environment.tokenizer === 'js-tiktoken@1.0.21/o200k_base', 'replay environment');
  check(list(runs, 2) && runs[0].mode === 'english' && runs[1].mode === 'file' &&
    equal(runs[0].states, runs[1].states), 'paired checkpoints');
  const { take, game, eveningService, soundtrack, samplePairs, assets, cues } = fixed;
  check([take, game, eveningService, soundtrack].every(digest) && samplePairs === 192000, 'replay constants');
  check(assets.Tidelands.fingerprint === game && Object.keys(assets).length === 10, 'game and model set');
  for (const name of ['Tidelands', ...models]) {
    const a = assets[name];
    check(digest(a.sha256) && digest(a.fingerprint) && integer(a.bytes) && a.bytes > 0 &&
      (name === 'Tidelands' || integer(a.triangles) && a.triangles > 0 &&
        Array.isArray(a.parts) && a.parts.length && a.parts.every(text)), name + ' output');
  }
  const strikes = ['BellEast', 'BellWest', 'BellEast', 'Landing'];
  check(list(cues, 4) && cues.every(({ frame, samplePair, sound, tick, event }, i) =>
    frame === 12 + 24 * i && samplePair === 2000 * frame && sound === 'score.rg#' + strikes[i] &&
    integer(tick) && event === (i === 3 ? 'main.rg#Arrived' : 'main.rg#Toll')) &&
    cues[0].tick === cues[2].tick && cues[1].tick < cues[0].tick && cues[0].tick < cues[3].tick, 'cue anchors');
  const states = runs[0].states;
  check(list(states, 4) && new Set(states.map(s => s.fingerprint)).size === 4 &&
    new Set(states.map(s => s.cameraAndLight.sha256)).size === 4, 'four distinct revisions');
  for (const [i, state] of states.entries()) {
    const camera = state.cameraAndLight, prior = states[i - 1];
    const changed = i ? [edits[i - 1].shot] : [];
    check(state.revision === pins.revisions[i] && digest(state.fingerprint) &&
      state.constantsSha256 === sha(JSON.stringify(fixed)), 'revision ' + i);
    check(equal(state.changed, changed) && digest(camera.sha256) &&
      equal(camera.changedRange, changes[i]) && camera.changedFrames === (i ? 24 : 0), 'camera schedule ' + i);
    for (const shot of shots) {
      check(digest(camera.shots[shot]) && digest(state.images[shot]) && (!prior ||
        (camera.shots[shot] !== prior.cameraAndLight.shots[shot]) === changed.includes(shot) &&
        (state.images[shot] !== prior.images[shot]) === changed.includes(shot)), 'shot ' + i + '/' + shot);
    }
  }
  // EveningService cuts at arch - 750 ms and arch + 650 ms, 30 Hz to 24 fps.
  const tick = cues[0].tick;
  const bridge = [Math.ceil((4 * tick - 90) / 5), Math.ceil((4 * tick + 78) / 5)];
  if (!integer(bridge[0]) || ![33, 34].includes(bridge[1] - bridge[0])) throw Error('bridge range');
  return { states, bridge };
}

function proxy(v, movie, check) {
  const { video, comparison: c, audio: a, warnings } = v;
  check(v.target === 'SecondBell' && v.output === 'build/film/second-bell.mp4' && v.manifest === movie.manifest &&
    integer(v.files) && v.files >= 2 && digest(v.sha256) && Array.isArray(warnings) && warnings.every(text), 'proxy evidence');
  check(equal(video, { frames: 96, range: full, width: 320, height: 180, rate: '24', codec: 'h264',
    pixelFormat: 'yuv420p', color: 'bt709', rangeMode: 'limited' }), 'proxy video');
  const metric = n => n === null || Number.isFinite(n);
  check(c.digestInManifest === true && c.frameDigest === movie.frameDigest &&
    [c.minSSIM, c.meanSSIM].every(n => Number.isFinite(n) && Math.abs(n) <= 1) && c.minSSIM <= c.meanSSIM + 1e-6 &&
    [c.worstSSIM, c.worstPSNR].every(i => integer(i) && i < 96) &&
    [c.psnrDb, c.minPsnrDb].every(metric) &&
    (c.psnrDb === null ? c.minPsnrDb === null : Number.isFinite(c.minPsnrDb) && c.minPsnrDb <= c.psnrDb), 'proxy comparison');
  check(a.rate === 48000 && a.channels === 2 && a.samples === 192000 && integer(a.containerSamples) &&
    Math.abs(a.containerSamples - a.samples) <= 48 && integer(a.decodedSamples) && a.decodedSamples <= a.samples + 1024 &&
    a.comparedSamples === Math.min(a.decodedSamples, a.samples) && a.comparedSamples >= a.samples - 48 &&
    metric(a.snrDb), 'proxy audio');
  for (const meter of [a.master, a.decoded]) {
    check(metric(meter.loudnessLufs) && ['samplePeak', 'truePeak', 'clippedSamples'].every(k =>
      list(meter[k], 2) && meter[k].every(n => Number.isFinite(n) && n >= 0)), 'audio meters');
  }
  return { sha256: v.sha256, meanSSIM: c.meanSSIM, minSSIM: c.minSSIM, psnrDb: c.psnrDb,
    minPsnrDb: c.minPsnrDb, decodedSamples: a.decodedSamples, comparedSamples: a.comparedSamples, snrDb: a.snrDb, warnings };
}

function audit(side, replay, delivery, result, check) {
  const { environment: host, settings, options } = delivery;
  const { environment, unchanged: fixed } = replay;
  const { states, bridge } = authoring(replay, check);
  check(delivery.reportSha256 === result.replaySha256 && delivery.scriptSha256 === pins.scriptSha256 &&
    delivery.protocolSha256 === pins.protocolSha256, 'delivery provenance');
  check(host.workers === 1 && host.engine === pins[side] && host.version === environment.riffglass &&
    ['node', 'zlib', 'platform', 'arch'].every(k => text(host[k]) && host[k] === environment[k]) &&
    [host.version, host.release, host.cpu, host.ffmpeg, host.ffprobe].every(text), 'delivery environment');
  check(equal(settings, { size: '320x180', spatial: 1, temporal: 1, pngOnly: true }) &&
    equal(options, { clean: true, movie: true }) && delivery.renderer === 'software' &&
    delivery.rate === 24 && delivery.frames === 96 && delivery.samplePairs === fixed.samplePairs &&
    delivery.take === fixed.take && delivery.soundtrack === fixed.soundtrack, 'delivery settings and inputs');

  const failures = { missed: 0, spill: 0, failedHits: 0, staleProbe: 0 };
  const decoded = new Map();
  function pass(p, label, fp, range = full) {
    const trailer = range === full;
    const count = range[1] - range[0];
    const sequence = sha(JSON.stringify([fp, 320, 180, { backend: 'software' }, 1, 1, 0]));
    const manifest = 'build/film/' + (trailer ? 'second-bell' : 'evening.bridge') + '.video.manifest.json';
    if (!p || !equal(p.range, range) || !list(p.frames, count) || !Array.isArray(p.drawn) || p.drawn.length > count) {
      throw new RangeError(label);
    }
    check(p.fingerprint === fp && p.sequence === 'build/_frames/' + sequence.slice(0, 24) &&
      p.manifest === manifest && digest(p.manifestSha256) && digest(p.sound) &&
      (!trailer || p.sound === fixed.soundtrack), label + ' identity or audio');
    check(p.frames.every(f => digest(f.png) && digest(f.rgba)) &&
      p.frameDigest === sha(p.frames.map(f => f.png).join('')), label + ' frame digests');
    for (const { png, rgba } of p.frames) {
      check(!decoded.has(png) || decoded.get(png) === rgba, label + ' inconsistent PNG decoding');
      decoded.set(png, rgba);
    }
    check(counts.every(k => integer(p[k])) && p.redrawn === p.drawn.length &&
      p.drawn.length === new Set(p.drawn).size && p.drawn.every(i => integer(i) && i >= range[0] && i < range[1]) &&
      p.redrawn + p.reusedFrames === count && p.reusedFromRevision + p.sameRevision === p.reusedFrames &&
      typeof p.reusedDelivery === 'boolean' && Number.isFinite(p.renderMs) && p.renderMs >= 0, label + ' counters');
    return { drawnRanges: ranges(p.drawn), redrawn: p.redrawn, crossRevision: p.reusedFromRevision,
      sameRevision: p.sameRevision, reusedDelivery: p.reusedDelivery };
  }
  function compare(a, b, label, claimed, range) {
    const diff = delta(a, b, range);
    for (const key of ['missed', 'spill', 'failedHits']) failures[key] += diff.check[key].length;
    check(equal(claimed, diff.check), label + ' reported differences');
    check(a.sound === b.sound && !diff.check.missed.length && !diff.check.spill.length &&
      !diff.rgbaSpill.length && !diff.skippedChanges.length, label + ' picture, sound or hit mismatch');
    return diff;
  }
  function cold(p, label) {
    check(p.redrawn === p.frames.length && p.reusedFrames === 0 && p.reusedDelivery === false, label + ' fresh delivery');
  }
  const { revisions, probe, evening, clean, movie } = delivery;
  if (!list(revisions, 4) || !list(evening, 2)) throw new RangeError('revision or bridge count');
  let changed = 0, unchangedRedraws = 0;
  result.revisions = [];
  for (const [i, entry] of revisions.entries()) {
    const { first, repeat } = entry, title = 'revision ' + i, fp = states[i].fingerprint;
    check(entry.revision === states[i].revision && entry.request === (edits[i - 1]?.request ?? null), title + ' request');
    const row = { index: i, shot: edits[i - 1]?.shot ?? null, ...pass(first, title, fp) };
    result.revisions.push(row);
    if (!i) cold(first, title);
    else {
      const diff = compare(revisions[i - 1].first, first, title, entry.check, changes[i]);
      Object.assign(row, diff.check, { rgbaSpill: diff.rgbaSpill, skippedChanges: diff.skippedChanges });
      check(first.sameRevision === 0 && !first.reusedDelivery, title + ' unexpected warm revision');
      changed += diff.check.changed;
      unchangedRedraws += diff.check.unchangedRedraws;
    }
    const warm = pass(repeat, title + ' repeat', fp);
    compare(first, repeat, title + ' repeat', repeat.check);
    if (repeat.redrawn || !repeat.reusedDelivery || repeat.reusedFromRevision) row.repeat = warm;
    if (repeat.reusedDelivery) check(first.manifestSha256 === repeat.manifestSha256, title + ' repeated manifest');
  }
  result.edits = { ...totals(revisions.slice(1).map(r => r.first)), changed, unchangedRedraws };
  result.repeats = totals(revisions.map(r => r.repeat));
  check(equal(delivery.edits, result.edits) && equal(delivery.repeats, result.repeats), 'reported totals');
  const expected = side === 'original' ? 0 : 216;
  result.prediction = { expected, actual: result.edits.reusedFromRevision,
    matched: result.edits.reusedFromRevision === expected &&
      revisions.slice(1).every(r => r.first.reusedFromRevision === expected / 3) };
  check(result.prediction.matched, 'predicted cross-revision hit count');

  const final = revisions[3].first, fp = states[3].fingerprint;
  result.repair = pass(probe?.pass, 'repair', fp);
  result.repair.staleHit = !probe.pass.drawn.includes(84);
  result.repair.otherRedraws = probe.pass.drawn.filter(i => i !== 84).length;
  failures.staleProbe = Number(result.repair.staleHit);
  check(probe.frame === 84 && probe.donor === 36 && final.frames[84].png !== final.frames[36].png &&
    probe.staleHit === result.repair.staleHit && !result.repair.staleHit, 'damaged frame 84');
  compare(final, probe.pass, 'repair', probe.check);
  result.bridge = { range: bridge, first: pass(evening[0], 'bridge', fixed.eveningService, bridge),
    repeat: pass(evening[1], 'bridge repeat', fixed.eveningService, bridge) };
  cold(evening[0], 'bridge');
  compare(evening[0], evening[1], 'bridge repeat', evening[1].check);
  result.clean = pass(clean, 'clean', fp);
  cold(clean, 'clean');
  compare(clean, final, 'clean', delivery.finalAgainstClean);
  result.movie = pass(movie, 'movie', fp);
  compare(final, movie, 'movie', movie.check);
  result.failures = failures;
  check(equal(delivery.failures, failures), 'reported failure counts');
  result.proxy = proxy(delivery.verification, movie, check);
  return { states, fixed, host, environment, revisions, evening };
}

function pair(a, b, check) {
  const omit = (obj, key) => Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key));
  check(equal(a.environment, b.environment) && equal(omit(a.host, 'engine'), omit(b.host, 'engine')), 'matched environments');
  const sameInputs = equal(omit(a.fixed, 'eveningService'), omit(b.fixed, 'eveningService'));
  const sameSchedule = a.states.every((s, i) => equal(s.cameraAndLight, b.states[i]?.cameraAndLight));
  check(sameInputs, 'game, take, assets, cues and soundtrack');
  const different = (left, right) => {
    const png = [], rgba = [], wrongHits = [];
    for (const [k, i] of indices(left.range).entries()) {
      const x = left.frames[k], y = right.frames[k];
      if (x.png !== y.png) png.push(i);
      if (x.rgba !== y.rgba) rgba.push(i);
      if ((x.png !== y.png || x.rgba !== y.rgba) && !right.drawn.includes(i)) wrongHits.push(i);
    }
    return { png, rgba, wrongHits, equalSound: left.sound === right.sound };
  };
  const rows = a.revisions.map(({ first }, i) => {
    const state = a.states[i], other = b.states[i];
    check(state.fingerprint !== other.fingerprint && equal(state.cameraAndLight, other.cameraAndLight) &&
      equal(state.images, other.images), 'video fingerprint, camera, light or review ' + i);
    const row = different(first, b.revisions[i].first);
    check(!row.png.length && !row.rgba.length && row.equalSound, 'first pass ' + i);
    return row;
  });
  const bridge = equal(a.evening[0].range, b.evening[0].range) ? different(a.evening[0], b.evening[0]) : null;
  check(a.fixed.eveningService !== b.fixed.eveningService && bridge && !bridge.png.length &&
    !bridge.rgba.length && bridge.equalSound, 'original bridge control');
  const count = key => rows.reduce((total, row) => total + row[key].length, 0);
  return { sameInputs, sameSchedule, pictures: 384, equalPng: 384 - count('png'), equalRgba: 384 - count('rgba'),
    wrongHits: count('wrongHits'), revisions: rows, bridge };
}

// The delivery binds the replay's original bytes, including its final newline.
export function compareReports(...inputs) {
  const issues = new Set(), report = { format: 'riffglass.second-bell-comparison/1', ranges: 'half-open' };
  const data = [];
  for (const [i, side] of ['original', 'candidate'].entries()) {
    const result = report[side] = {};
    const check = (ok, label) => { if (!ok) issues.add(side + ' / ' + label); };
    let stage = 'replay JSON';
    try {
      const [one, two] = inputs.slice(i * 2, i * 2 + 2);
      if (one) result.replaySha256 = sha(one);
      if (two) result.deliverySha256 = sha(two);
      const replay = JSON.parse(one);
      stage = 'delivery JSON';
      const delivery = JSON.parse(two);
      result.status = ['complete', 'running', 'failed'].includes(delivery?.status) ? delivery.status : 'unknown';
      check(result.status === 'complete' && delivery.error === undefined, 'incomplete or failed delivery');
      if (result.status !== 'complete') {
        result.recorded = { revisions: delivery?.revisions?.length ?? null, bridges: delivery?.evening?.length ?? null,
          repair: Boolean(delivery?.probe?.pass), clean: Boolean(delivery?.clean), movie: Boolean(delivery?.movie),
          verified: Boolean(delivery?.verification) };
      }
      stage = 'receipt structure';
      data[i] = audit(side, replay, delivery, result, check);
    } catch (error) {
      check(false, 'missing or invalid ' + (error instanceof RangeError ? error.message : stage));
    }
  }
  if (data[0] && data[1]) {
    report.comparison = pair(data[0], data[1], (ok, label) => { if (!ok) issues.add('pair / ' + label); });
    const a = report.original.proxy.sha256, b = report.candidate.proxy.sha256;
    report.sameEncodedBytes = digest(a) && digest(b) ? a === b : null;
  }
  report.issues = [...issues];
  report.passed = !issues.size;
  return report;
}

function read(path) {
  try {
    const file = statSync(path).isDirectory() ? join(path, 'report.json') : path;
    const info = statSync(file);
    if (info.isFile() && info.size <= 8 * 1024 * 1024) return readFileSync(file);
  } catch { /* Include unavailable evidence in the result. */ }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const paths = process.argv.slice(2);
  if (paths.length !== 4) throw Error('Pass ORIGINAL_REPLAY ORIGINAL_DELIVERY CANDIDATE_REPLAY CANDIDATE_DELIVERY.');
  const result = compareReports(...paths.map(read));
  console.log(JSON.stringify(result, null, 2));
  if (!result.passed) process.exitCode = 1;
}
