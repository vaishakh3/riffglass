// Frozen evidence only. No model, planner, browser, or attempt output directory needed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import validator from 'gltf-validator';
import { summarizeStudies, summarizeStudy } from '../benchmarks/authoring/study-summary.mjs';
import { auditPilot } from '../benchmarks/authoring/tolerance.mjs';
import { pngPixels } from '../src/png-input.mjs';

const dir = new URL('../docs/release/agent-proof/fixed-7/', import.meta.url);
const read = name => readFileSync(new URL(name, dir));
const json = name => JSON.parse(read(name));
const sha = data => createHash('sha256').update(data).digest('hex');
const sealed = {
  "pilot.json": "e8f0de5dbe05cf09cc411ae6bee04d697a9db568e4883d5d5c048f3524dc6ed6",
  "../fixed-15/pilot.json": "1717fe7341cabcbeda448591134924909b3c6927802700c87b565d62bfe7ff2b",
  "../fixed/pilot.json": "ecbe60ad0d1924bd825bf07d971d9168de3950404ce661a85ea48e639f74c46d",
  "holdout.json": "3cb0759ca6cb77d4452b52070451e5735f631a43ce679a491ff9a0835a211037",
  "../fixed-15/holdout.json": "8ea5ae13b939dfd8cdf5b37181f3ef990a1dfe337491dbcd4d4272e33473bc24",
  "../fixed/holdout.json": "d58c642e6fee97b74898f5d1930772636edd9009b7b3133caf69b491ccae18f4",
  "summary.json": "14accacf07aa5600e999aee7b20b15a03c7180c5be67ab93ce38de83ce29414a",
  "review.json": "63ff6b1e568906879592b3ba545f14eb710ab2fe6b658d349d83315fbcaf15f8"
};
const summary = json('summary.json'), review = json('review.json');
const catalog = json('../../../../benchmarks/authoring/holdout/briefs.json');
const suites = ['pilot','holdout'], modes = ['inventory','review'];
const data = Object.fromEntries(suites.map(s => [s, json(s + '.json')]));
const get = (rows, task, mode, seed) => rows.find(r => r.task === task && r.mode === mode && r.seed === seed);
const sum = xs => xs.every(Number.isFinite) ? xs.reduce((a,b) => a + b, 0) : null;
const delivered = suites.flatMap(suite => summary[suite].deliveries.map(d => ({ ...d, suite })));
const unique = kind => [...new Set(delivered.map(d => d.files[kind]))];

function outcomes(pairs, i) {
  const counts = { both: 0, leftOnly: 0, rightOnly: 0, neither: 0 };
  for (const [a,b] of pairs) {
    const ok = row => row.attempts.at(i)?.check.passed === true;
    counts[ok(a) ? (ok(b) ? 'both' : 'leftOnly') : (ok(b) ? 'rightOnly' : 'neither')]++;
  }
  return counts;
}
function checkMatrix(m, pairs) {
  assert.equal(m.pairs.length, pairs.length);
  for (const [k,i] of [['first',0],['final',-1]]) assert.deepEqual(m[k], outcomes(pairs, i));
}
function compare(group, rows) {
  const turns = rows.flatMap(r => r.attempts);
  const ends = rows.flatMap(r => r.attempts.slice(-1));
  assert.equal(group.scheduled, rows.length);
  assert.equal(group.attempted, ends.length);
  assert.equal(group.blocked, rows.filter(r => r.status === 'blocked').length);
  assert.equal(group.first.passed, rows.filter(r => r.attempts[0]?.check.passed).length);
  assert.equal(group.final.passed, rows.filter(r => r.status === 'passed').length);
  assert.equal(group.repairs, rows.filter(r => r.attempts.length === 2).length);
  assert.equal(group.literalAcceptance, turns.filter(a => a.text === '[]' && a.metadata?.operation === 'accepted').length);
  for (const field of ['calls','input','output']) {
    const total = a => sum(a.map(t => t.incompleteMeter ? null : t[field]));
    assert.equal(group.cost[field], total(turns));
    assert.equal(group.cost.first[field], total(rows.flatMap(r => r.attempts.slice(0,1))));
    assert.equal(group.cost.retries[field], total(rows.flatMap(r => r.attempts.slice(1))));
  }
  assert.equal(group.cost.elapsedMs, sum(ends.map(a => a.elapsedMs)));
}
test('frozen fixed inventory reports retain all scheduled parent, edit, and delivery outcomes by mode and seed', () => {
  for (const [name, digest] of Object.entries(sealed)) assert.equal(sha(read(name)), digest, name);
  assert.equal(summary.schema, 'riffglass.fixed-comparison/1');
  assert.equal(summary.tree, '639dfa450071670340ecf0bfef657bd4d6c1a1ef');
  assert.equal(summary.rehearsal, false);
  for (const suite of suites) {
    const r = data[suite], base = json('../fixed-15/' + suite + '.json'), ref = json('../fixed/' + suite + '.json');
    assert.equal(r.complete, true);
    assert.equal(r.cases.length, suite === 'pilot' ? 18 : 72);
    assert.equal(r.model.sha256, '509287f78cb4d4cf6b3843734733b914b2c158e43e22a7f4bf5e963800894d3c');
    assert.equal(r.revision, '96eb152ee1257913542ef200b6f427f44bb42815');
    assert.equal(r.protocol.id, 'riffglass-fixed-inventory/1');
    assert.deepEqual([r.reference, r.humanRepairs, r.liveVision], [false, 0, false]);
    assert.equal(summary[suite].sha256, sha(read(suite + '.json')));
    assert.deepEqual(r.protocol, base.protocol);
    for (const key of ['files','versions','revision','renderer','limits']) {
      assert.deepEqual(r[key], base[key]);
      assert.deepEqual(r[key], ref[key]);
    }
    assert.equal(summarizeStudy(ref).totals.calls, 0);
    if (suite === 'pilot') assert.deepEqual(summary.pilot.margins,
      { baseline: auditPilot(base), current: auditPilot(r) });
    const s = summarizeStudies([base, r]);
    for (const key of ['sameTaskSeeds','sameBudgets','sameTrialSchedule','sameSystemPrompts','samePromptFunction'])
      assert.equal(s[key], true);
    const { audit, deliveries } = summary[suite];
    const turns = r.cases.flatMap(row => row.attempts);
    assert.equal(audit.attempts, turns.length);
    assert.equal(audit.inputs, turns.filter(a => a.evidence['input.json']).length);
    assert.equal(audit.samples, turns.flatMap(a => a.check.samples ?? []).length);
    assert.equal(audit.sources, turns.filter(a => a.check.source).length);
    assert.equal(audit.lowered + audit.rejections + audit.skippedLowering, turns.length);
    assert.deepEqual(deliveries.map(d => [d.task,d.seed,d.mode,d.track,d.attempt]),
      r.cases.filter(x => x.status === 'passed').map(x => [x.task,x.seed,x.mode,x.track,x.attempts.length]));
    for (const [label, summaryKey] of [[base, 'baseline'], [r, 'current']]) {
      const report = summary[suite][summaryKey];
      for (const g of summarizeStudy(label).groups) {
        const key = g.variant ?? g.track;
        const rows = label.cases.filter(c => c.mode === g.mode && c.track === g.track && c.variant === g.variant);
        compare(report.grouped[key][g.mode], rows);
        if (g.mode === 'inventory') checkMatrix(report.armPairs[key],
          rows.map(a => [a, get(label.cases, a.task, 'review', a.seed)]));
        if (label === r) checkMatrix(summary[suite].modelPairs[key][g.mode],
          rows.map(b => [get(base.cases, b.task, b.mode, b.seed), b]));
      }
      if (suite === 'holdout') for (const mode of modes) {
        const pairs = label.cases.filter(c => c.mode === mode && c.variant === 'primary').map(a => {
          const { design } = catalog.simple.find(s => s.id === a.task);
          const other = catalog.simple.find(s => s.variant === 'alternate' && s.design === design);
          return [a, get(label.cases, other.id, a.mode, a.seed)];
        });
        assert.equal(pairs.length, 12);
        checkMatrix(report.wording[mode], pairs);
      }
    }
  }
});
test('all published delivery files match their successful checks and revalidate as glTF', async () => {
  const files = new Set(), checked = new Set();
  for (const { suite, task, mode, seed, attempt, files: paths } of delivered) {
    const row = get(data[suite].cases, task, mode, seed);
    const c = row.attempts[attempt-1].check;
    assert.equal(c.passed, true);
    for (const k of ['source','glb','mp4']) {
      const name = paths[k];
      assert.match(name, /^media\/[\w-]+\.(rg|glb|mp4)$/);
      const bytes = read(name);
      assert.deepEqual([sha(bytes), bytes.length], [c[k].sha256, c[k].bytes]);
      files.add(name.slice(6));
      if (k === 'glb' && !checked.has(name)) {
        const { issues, info } = await validator.validateBytes(bytes);
        assert.deepEqual([issues.numErrors, issues.numWarnings, info.totalTriangleCount], [0, c.glb.warnings, c.glb.triangles]);
        checked.add(name);
      }
    }
  }
  assert.deepEqual(readdirSync(new URL('media/', dir)).sort(), [...files].sort());
});
test('the unblinded contact sheets preserve checker pixels and show no replacement frames', () => {
  for (const sheet of summary.sheets) {
    const { width, height, cells, suite, filename } = sheet;
    const png = read(filename), pixels = pngPixels(png, width, height);
    assert.equal(sheet.sha256, sha(png));
    assert.equal(sheet.pixelsSha256, sha(pixels));
    assert.equal(cells.length, width * height / (320 * 180));
    for (const [i, cell] of cells.entries()) {
      const row = get(data[suite].cases, cell.task, cell.mode, cell.seed);
      const sample = row.attempts.at(-1)?.check.samples?.find(s => s.frame === cell.frame);
      assert.equal(cell.sampleSha256, sample?.sha256 ?? null);
      const tile = Buffer.alloc(320 * 180 * 4);
      for (let n = 0; n < 180; n++) {
        const start = ((Math.floor(i / (width/320)) * 180 + n) * width + i * 320 % width) * 4;
        pixels.copy(tile, n * 1280, start, start + 1280);
      }
      if (sample) assert.equal(sha(tile), cell.pixelsSha256);
      else assert.ok(tile.every(b => b === 0) && cell.pixelsSha256 === null);
    }
  }
});
test('each anonymous review covers every distinct delivered open film within its brief and keeps disagreements', () => {
  const expected = new Map(), aliases = new Set();
  assert.deepEqual(review.questions, {
  "x1": [
    "Stall recognizable from two sides?",
    "Striped shade?",
    "Fruit and vendor space both visible?"
  ],
  "x2": [
    "Readable face?",
    "Winding key visible?",
    "Asymmetric silhouette?"
  ]
});
  for (const d of delivered.filter(d => d.track === 'open')) {
    const key = d.task + '/' + sha(read(d.files.mp4));
    if (!expected.has(key)) expected.set(key, []);
    expected.get(key).push({ mode: d.mode, seed: d.seed, attempt: d.attempt });
  }
  assert.equal(review.films, expected.size);
  assert.equal(review.decisionsPerReviewer, expected.size * 3);
  if (!expected.size) {
    assert.equal(review.status, 'unreviewed-no-deliveries');
    assert.deepEqual(review.reviewers, {});
    return;
  }
  assert.equal(review.status, 'reviewed');
  assert.deepEqual(Object.keys(review.reviewers), ['a','b']);
  const key = r => r.task + '/' + r.mp4Sha256;
  for (const rows of Object.values(review.reviewers)) {
    assert.deepEqual(rows.map(key).sort(), [...expected.keys()].sort());
    for (const r of rows) {
      assert.match(r.alias, /^[A-Z]{5}$/);
      assert.ok(!aliases.has(r.alias));
      aliases.add(r.alias);
      assert.deepEqual(r.slots, expected.get(key(r)));
      assert.equal(r.briefSha256, sha(catalog.open.find(t => t.id === r.task).brief));
      assert.match(r.pngSha256, /^[0-9a-f]{64}$/);
      assert.ok(r.answers.length === 3 && r.answers.every(x => typeof x === 'boolean') && r.comment.trim());
    }
  }
  const disagreements = [];
  for (const a of review.reviewers.a) {
    const b = review.reviewers.b.find(r => key(r) === key(a));
    assert.equal(a.pngSha256, b.pngSha256);
    a.answers.forEach((x,i) => { if (x !== b.answers[i])
      disagreements.push({ a: a.alias, b: b.alias, question: review.questions[a.task][i] }); });
  }
  assert.deepEqual(disagreements, review.disagreements);
});
test('decode the complete two-second video and nominal PCM interval for every distinct MP4',
  { skip: process.env.RIFFGLASS_MEDIA_TEST !== '1' }, () => {
    let sync = '-fps_mode';
    for (const name of unique('mp4')) {
      const path = fileURLToPath(new URL(name, dir));
      const { streams } = JSON.parse(execFileSync('ffprobe',
        ['-v','error','-threads','1','-count_frames','-show_streams','-of','json',path]));
      const v = streams.find(s => s.codec_type === 'video'), a = streams.find(s => s.codec_type === 'audio');
      assert.deepEqual([v.codec_name, v.width, v.height, v.r_frame_rate, v.nb_read_frames], ['h264',320,180,'24/1','48']);
      assert.deepEqual([a.codec_name, a.channels, a.sample_rate, a.duration_ts], ['aac',2,'48000',96000]);
      const decode = args => execFileSync('ffmpeg', ['-nostdin','-v','error','-xerror','-threads','1','-filter_threads','1',
        '-i',path,...args,'-threads','1','pipe:1'], { stdio: 'pipe', maxBuffer: 12 * 1024 * 1024 });
      const samples = decode(['-map','0:a:0','-af','atrim=end_sample=96000','-f','s16le']);
      const video = () => decode(['-map','0:v:0',sync,'passthrough','-pix_fmt','rgb24','-c:v','rawvideo',
        '-f','framehash','-hash','sha256']);
      let hashes;
      try { hashes = video(); }
      catch (error) {
        // FFmpeg 4.4 requires the old global spelling, removed in 9.
        if (sync !== '-fps_mode' || !error.stderr?.toString().includes("Unrecognized option 'fps_mode'")) throw error;
        sync = '-vsync';
        hashes = video();
      }
      const film = hashes.toString('utf8').trim().split('\n').filter(s => s && !s.startsWith('#'));
      assert.equal(film.length, 48);
      const angles = [];
      for (const [i,line] of film.entries()) {
        const [, , pts, duration, size, digest] = line.split(',').map(s => s.trim());
        assert.deepEqual([Number(pts),Number(duration),Number(size)], [i,1,320 * 180 * 3]);
        if (i % 4 === 0) angles.push(digest);
      }
      assert.equal(samples.length, 96000 * 2 * 2);
      for (const suite of suites.filter(s => Object.hasOwn(summary[s].films, name))) {
        assert.equal(samples.every(b => b === 0), summary[suite].films[name].silent16);
        if (process.env.RIFFGLASS_EXACT_RGB_TEST === '1')
          assert.deepEqual(angles, summary[suite].films[name].angles);
      }
    }
  });
