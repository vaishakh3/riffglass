// Read-only delivery audit. Never import a plan, call a drafter, or render a scene.
// See README for portable commands and the files needed for an offline replay.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { summarizeStudy } from '../../../../benchmarks/authoring/study-summary.mjs';

const folder = dirname(fileURLToPath(import.meta.url));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const bytes = name => readFileSync(join(folder, name));
const read = name => JSON.parse(bytes(name));
const runs = ['transfer-v2', 'transfer-v1', 'holdout-v2', 'pilot-v2',
  'transfer-recheck', 'holdout-recheck', 'pilot-recheck'];
const files = { source: 'project/main.rg', glb: 'project/build/model.glb', mp4: 'project/build/film.mp4' };
const revision = '9329e1bd2757d654f8b732af315bb2030584558f';
const recheck = 'd3091f55c15b15b1b9615dfcb71ac7a3652e1c7f';
const readers = {
  recheck: '99e431887a86b2120daf9160e6c08cdf257e3c34df6fa4ac46c48ce95762d96b',
  v1: 'f1866cfa3cad586a09c5902cfab54bc13ecb8013fb9b348aae8d5df4b7cfb228',
  v2: '0d6fb7b8c84e3639538e0ca9e851aea46b822e91d1ff3ff05cdd508ffb8e0f4a',
};

// Optional provenance check. Read exact blobs from local history even if the
// working tree has changed. The isolated control substituted just the reader.
function verifyHistory(report, generation) {
  for (const [path, hash] of Object.entries({ ...report.files, 'package-lock.json': report.versions.lockSha256 })) {
    assert.match(path, /^(?:(?:benchmarks\/authoring|src)\/[a-z0-9./-]+|package-lock\.json)$/);
    assert.ok(!path.includes('..'));
    const commit = generation === 'v1' && path === 'src/brief.mjs'
      ? '96eb152ee1257913542ef200b6f427f44bb42815' : report.revision;
    const blob = execFileSync('git', ['cat-file', 'blob', commit + ':' + path], { cwd: folder });
    assert.equal(digest(blob), hash, path);
  }
}

// A small independent decoder for this exact non-interleaved, unquantized
// glTF subset. Check real indexed bounds, assigned colors and triangle counts.
// Do not use the authoring engine, glTF validator or the Three.js importer.
function inspectGlb(buffer, check) {
  assert.equal(buffer.toString('ascii', 0, 4), 'glTF');
  assert.equal(buffer.readUInt32LE(4), 2);
  assert.equal(buffer.readUInt32LE(8), buffer.length);
  assert.equal(buffer.toString('ascii', 16, 20), 'JSON');
  const end = 20 + buffer.readUInt32LE(12);
  const data = JSON.parse(buffer.toString('utf8', 20, end));
  assert.equal(buffer.readUInt32LE(end + 4), 0x004e4942);
  const binary = buffer.subarray(end + 8);
  assert.equal(buffer.readUInt32LE(end), binary.length);
  assert.deepEqual(data.nodes, [{ name: 'Model', mesh: 0 }]);
  assert.equal(data.meshes.length, 1);
  const prims = data.meshes[0].primitives;
  assert.equal(prims.length, check.geometry.parts.length);
  function accessor(index, type, componentType, stride) {
    const spec = data.accessors[index], view = data.bufferViews[spec.bufferView];
    assert.deepEqual([spec.type, spec.componentType, view.buffer, view.byteStride ?? stride],
      [type, componentType, 0, stride]);
    const start = (view.byteOffset ?? 0) + (spec.byteOffset ?? 0);
    assert.ok(start >= 0 && spec.count * stride <= view.byteLength && start + spec.count * stride <= binary.length);
    return i => {
      assert.ok(i >= 0 && i < spec.count);
      return start + i * stride;
    };
  }
  const colors = linear => Math.round(255 * (linear <= 0.0031308 ? 12.92 * linear :
    1.055 * linear ** (1 / 2.4) - 0.055)).toString(16).padStart(2, '0');
  let triangles = 0;
  for (const [slot, primitive] of prims.entries()) {
    assert.equal(primitive.mode ?? 4, 4);
    const position = accessor(primitive.attributes.POSITION, 'VEC3', 5126, 12);
    const index = accessor(primitive.indices, 'SCALAR', 5123, 2);
    const count = data.accessors[primitive.indices].count;
    assert.ok(count > 0 && count % 3 === 0);
    triangles += count / 3;
    const expected = check.geometry.parts[slot];
    const factors = data.materials[primitive.material].pbrMetallicRoughness.baseColorFactor;
    assert.equal('#' + factors.slice(0, 3).map(colors).join(''), expected.color);
    const extents = Array.from({ length: 3 }, () => [Infinity, -Infinity]);
    for (let i = 0; i < count; i++) {
      const start = position(binary.readUInt16LE(index(i)));
      for (const [axis, range] of extents.entries()) {
        const v = binary.readFloatLE(start + axis * 4);
        range[0] = Math.min(range[0], v);
        range[1] = Math.max(range[1], v);
      }
    }
    for (const [axis, [min, max]] of extents.entries()) {
      assert.ok(Math.abs((max + min) / 2 - expected.at[axis]) < 1e-5, 'Part center mismatch.');
      assert.ok(Math.abs(max - min - expected.size[axis]) < 1e-5, 'Part dimension mismatch.');
    }
  }
  assert.equal(triangles, check.glb.triangles);
  assert.equal(triangles, check.geometry.triangles);
}

function decode(path, video) {
  const file = join(folder, path);
  const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
    'stream=codec_type,codec_name,width,height,avg_frame_rate,duration,sample_rate,channels', '-of', 'json', file]));
  assert.equal(streams.length, 2);
  const [v, a] = streams;
  assert.deepEqual([v.codec_type, v.codec_name, v.width, v.height, v.avg_frame_rate, Number(v.duration)],
    ['video', 'h264', 320, 180, '24/1', 2]);
  assert.deepEqual([a.codec_type, a.codec_name, Number(a.sample_rate), a.channels, Number(a.duration)],
    ['audio', 'aac', 48000, 2, 2]);
  const ffmpeg = args => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-threads', '1',
    '-filter_threads', '1', '-i', file, ...args, 'pipe:1'], { stdio: 'pipe', maxBuffer: 9 * 1024 * 1024 });
  const frames = sync => ffmpeg(['-map', '0:v', sync, 'passthrough', '-pix_fmt', 'rgb24',
    '-c:v', 'rawvideo', '-threads', '1', '-f', 'rawvideo']);
  let pixels;
  try {
    pixels = frames(video.sync);
  } catch (error) {
    // FFmpeg 4.4 predates the per-stream flag. Keep every decoded frame.
    if (!error.stderr?.toString().includes("Unrecognized option 'fps_mode'")) throw error;
    video.sync = '-vsync';
    pixels = frames(video.sync);
  }
  const size = 320 * 180 * 3;
  assert.equal(pixels.length, 48 * size);
  const hashes = Array.from({ length: 48 }, (_, i) => digest(pixels.subarray(i * size, (i + 1) * size)));
  assert.ok(new Set(hashes).size > 1);
  const pcm = ffmpeg(['-map', '0:a', '-af', 'atrim=end_sample=96000', '-c:a', 'pcm_s16le', '-f', 's16le']);
  assert.equal(pcm.length, 96000 * 2 * 2);
  assert.ok(pcm.every(v => v === 0), 'Expected silence in the exact two-second presentation interval.');
  return { path, rgbSha256: digest(pixels), frames: hashes.length, distinct: new Set(hashes).size, stereoSamples: pcm.length / 4 };
}

// The runner records an empty generation first. The host fills the plan and
// text on the proposal, then measures preflight again after recording the reply.
function verifyJournal(c, report, journals) {
  const a = c.attempts[0];
  const entry = name => journals[a.evidence[name]];
  const parse = name => JSON.parse(entry(name));
  assert.deepEqual(parse('generation.json'), {
    seed: 17, calls: 0, text: '', input: 0, output: 0, stop: 'reference', inferenceMs: 0, generationMs: 0,
  });
  const proposal = parse('proposal.json');
  const { elapsedMs, evidence, check, ...recorded } = a;
  assert.ok(proposal.preflightMs <= a.preflightMs && a.preflightMs <= elapsedMs);
  assert.deepEqual(proposal, { ...recorded, preflightMs: proposal.preflightMs, ...(!check.passed && { check }) });
  assert.equal(entry('response.txt'), a.text);
  if (!check.passed) {
    assert.deepEqual(Object.keys(evidence).sort(), ['generation.json', 'proposal.json', 'response.txt']);
    return;
  }
  const parent = c.parent && report.cases.find(p => p.task === c.parent).attempts[0].check;
  const request = { task: c.task, mode: 'plan', text: a.text, parent };
  assert.equal(parse('checking.json').sha256, digest(JSON.stringify(request, null, 2) + '\n'));
  const timing = entry('timing.jsonl').trim().split('\n').map(s => JSON.parse(s));
  assert.deepEqual(timing.map(t => t.name), ['ffmpeg', 'probe', 'decode-video', 'decode-audio', 'project']);
  for (const meter of timing.slice(0, -1)) assert.equal(meter.status, 0);
  assert.equal(Math.round(timing[0].elapsedMs), check.ms.ffmpeg);
  assert.equal(Math.round(timing.at(-1).cpuMs), check.nodeCpuMs);
}

// The archive is a map from SHA-256 to UTF-8 text. Rebuild only known journal
// files in a new private folder. The archive has no executable or path entries.
export function verify({ media = false, history = false } = {}) {
  const { journals, frameHashes } = JSON.parse(gunzipSync(bytes('journals.json.gz'), { maxOutputLength: 1024 * 1024 }));
  const deliveries = read('deliveries.json');
  const video = { sync: '-fps_mode' };
  const seen = new Set(), frames = new Set(), videos = new Map(), studies = {};
  const temp = mkdtempSync(join(tmpdir(), 'riffglass-proof-'));
  try {
    for (const run of runs) {
      const root = join(temp, run), report = read(run + '/results.json');
      const [suite, generation] = run.split('-');
      assert.ok(report.reference && report.complete && report.suite === suite && report.revision === (generation === 'recheck' ? recheck : revision));
      assert.equal(report.protocol.id, 'riffglass-fixed-inventory/' + (generation === 'v1' ? 1 : 2));
      assert.equal(report.files['src/brief.mjs'], readers[generation]);
      const raw = summarizeStudy(report);
      if (history) verifyHistory(report, generation);
      assert.deepEqual(Object.keys(deliveries[run]), raw.artifacts.files.map(f => f.task));
      mkdirSync(root);
      writeFileSync(join(root, 'manifest.json'), bytes(run + '/manifest.json'));
      for (const c of report.cases) {
        assert.match(c.task, /^[a-z0-9]+$/);
        assert.equal(c.seed, 17);
        assert.equal(c.attempts.length, 1);
        const a = c.attempts[0];
        const dir = join(root, c.task + '-reference-17-1');
        mkdirSync(dir);
        writeFileSync(join(dir, 'attempt.json'), JSON.stringify(a));
        for (const [path, sha] of Object.entries(a.evidence)) {
          if (Object.values(files).includes(path)) continue;
          assert.match(path, /^(?:generation\.json|proposal\.json|response\.txt|checking\.json|check\.json|timing\.jsonl)$/);
          assert.equal(sha, digest(journals[sha]));
          writeFileSync(join(dir, path), journals[sha]);
          seen.add(sha);
        }
        verifyJournal(c, report, journals);
        const check = a.check;
        if (!check.passed) {
          assert.equal(a.plan, null);
          assert.equal(check.failure.stage, 'lower');
          assert.equal(a.metadata.reason, check.failure.reason);
          continue;
        }
        const artifacts = deliveries[run][c.task];
        assert.equal(JSON.stringify(a.plan), a.text);
        mkdirSync(join(dir, 'project/build'), { recursive: true });
        for (const [type, destination] of Object.entries(files)) {
          const source = artifacts[type];
          assert.match(source, /^(?:assets\/[a-z0-9-]+|\.\.\/fixed\/(?:stool|signal|buoy))\.(?:rg|glb|mp4)$/);
          assert.ok(lstatSync(join(folder, source)).isFile());
          const value = bytes(source);
          assert.equal(value.length, check[type].bytes);
          assert.equal(digest(value), check[type].sha256);
          writeFileSync(join(dir, destination), value);
          if (type === 'glb') inspectGlb(value, check);
          if (type === 'mp4' && !videos.has(source)) videos.set(source, media ? decode(source, video) : null);
        }
        const ordered = frameHashes[check.mp4.frameDigest];
        assert.deepEqual(check.samples.map(s => s.frame), [0, 12, 24, 36, 46]);
        assert.equal(ordered.length, 48);
        assert.equal(digest(ordered.join('')), check.mp4.frameDigest);
        for (const s of check.samples) assert.equal(ordered[s.frame], s.sha256);
        frames.add(check.mp4.frameDigest);
      }
      const checked = summarizeStudy(report, { root });
      studies[run] = { groups: checked.groups, totals: checked.totals, deliveries: checked.artifacts.count };
    }
    assert.equal(seen.size, Object.keys(journals).length);
    assert.equal(frames.size, Object.keys(frameHashes).length);
    return { studies, journals: seen.size, frameLists: frames.size, movies: videos.size,
      ...(media && { decoded: [...videos.values()] }) };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const result = verify({ media: process.argv.includes('--media'), history: process.argv.includes('--history') });
  console.log(JSON.stringify(result, null, 2));
}
