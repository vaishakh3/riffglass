// Audit the two frozen, complete transfer runs. No model, working project
// or renderer is needed. The optional --engine flag replays host lowering.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { summarizeStudy } from '../../../../benchmarks/authoring/study-summary.mjs';
import { digest, frozenEngine, json, replay } from './replay.mjs';
import { describe } from './summary.mjs';
import { sheets } from './sheets.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const referenceBytes = readFileSync(join(here, '../spatial/transfer-v2/results.json'));
assert.equal(digest(referenceBytes), 'c49db5c9b157d17882ba9f7d7c3f793de6f85e8ccc6a7aa06ebfede4ac0daf60');
export const reference = JSON.parse(referenceBytes);
export const models = ['1.5b','7b'];
export const products = { source: 'project/main.rg', glb: 'project/build/model.glb', mp4: 'project/build/film.mp4' };
export const slot = (c,i) => [c.task,c.mode,c.seed,i+1].join('-');
export const textFile = /^(?:(?:input|generation|proposal|reserved|checking|check)\.json|(?:timing|stream)\.jsonl|response\.txt)$/;

// Only the two released transfers are inputs. A pilot, rehearsal, rerun,
// partial session or modified journal cannot be substituted for either.
const sealed = {
  '1.5b': {
    results: '37886a2bdad0d554e8e1261c0d8c0bc81ea2dd856cddfd5f9832136b1fa2bd9d',
    manifest: '7ebb7aa89495dd7f2c9e3ee48b69d7ebd5c5d81bcc692109e34c66ef8421cc82',
  },
  '7b': {
    results: 'fb13aed821397c9e248c0366110377994103abad9fba432202d4572fd6d52891',
    manifest: '01fd0e835b9e6dfc4198b717d540d9969254aa8fa861b53937041d7e2cb48bb5',
  },
};
export function session(name, read) {
  const results = read('results.json'), manifest = read('manifest.json');
  assert.equal(digest(results), sealed[name].results, name + ' results digest mismatch.');
  assert.equal(digest(manifest), sealed[name].manifest, name + ' manifest digest mismatch.');
  return { results, manifest };
}

export function reader(root) {
  const dir = realpathSync(root);
  return file => {
    const path = join(dir, file);
    assert.ok(lstatSync(path).isFile() && realpathSync(path).startsWith(dir + sep), 'Unexpected file ' + file);
    return readFileSync(path);
  };
}

// Use every task once per arm, with the frozen reader, judge and run settings.
// summarizeStudy additionally reconstructs order, attempts and parent gates.
export function validate(name, r, root) {
  assert.deepEqual([r.suite,r.reference,r.complete,r.humanRepairs,r.liveVision], ['transfer',false,true,0,false]);
  assert.equal(r.model.name, 'Qwen2.5-Coder-' + name.toUpperCase() + '-Instruct');
  assert.equal(r.revision, '9329e1bd2757d654f8b732af315bb2030584558f');
  for (const k of ['files','versions','limits','renderer']) assert.deepEqual(r[k], reference[k]);
  assert.equal(r.protocol.id, reference.protocol.id);
  assert.deepEqual(r.protocol.metadata, reference.protocol.metadata);
  assert.deepEqual(r.protocol.arms.map(a => a.id), ['inventory','review']);
  assert.equal(r.schedule.length, 20);
  assert.ok(r.schedule.every(x => x.seed === 17 && x.track !== 'open'));
  assert.equal(r.elapsedMs, r.sessions.reduce((n,session) => n + session.elapsedMs, 0));
  summarizeStudy(r, { root });
}

// Optional offline decoding. SHA-256 always covers exact MP4 delivery bytes.
function decode(path, video) {
  const ff = args => execFileSync('ffmpeg', ['-v','error','-xerror','-nostdin','-threads','1','-filter_threads','1',
    '-i',path,...args,'-threads','1','pipe:1'], { stdio: 'pipe', maxBuffer: 2 * 1024 * 1024 });
  const md5 = () => ff(['-map','0:v',video.sync,'passthrough','-f','framemd5']);
  let hashes;
  try { hashes = md5(); }
  catch (error) {
    // Only fall back for FFmpeg versions that predate -fps_mode.
    if (video.sync !== '-fps_mode' || !error.stderr?.toString().includes("Unrecognized option 'fps_mode'")) throw error;
    video.sync = '-vsync';
    hashes = md5();
  }
  const frames = hashes.toString().split('\n')
    .filter(s => s.startsWith('0,'));
  assert.equal(frames.length, 48);
  assert.ok(new Set(frames.map(s => s.split(',').at(-1))).size > 1);
  const audio = ff(['-map','0:a','-af','atrim=end_sample=96000','-f','s16le']);
  assert.ok(audio.length === 96000 * 4 && audio.every(b => !b));
}

export async function verify({ directory = here, engine, media = false } = {}) {
  const read = reader(directory), frozen = await frozenEngine(engine, reference);
  const summary = JSON.parse(read('summary.json'));
  const archive = JSON.parse(gunzipSync(read('journals.json.gz'), { maxOutputLength: 8 * 1024 * 1024 }));
  const { journals, frameHashes, samples } = archive;
  const video = { sync: '-fps_mode' };
  const used = new Set(), sampled = new Set(), movies = new Set(), frames = new Set();
  const reports = {}, deliveries = {};
  const temp = mkdtempSync(join(tmpdir(), 'riffglass-spatial-'));
  try {
    for (const name of models) {
      const root = join(temp, name);
      const { results, manifest } = session(name, file => read(name + '/' + file));
      const r = reports[name] = JSON.parse(results);
      validate(name, r);
      if (frozen) assert.deepEqual(r.protocol, frozen.protocol);
      mkdirSync(root);
      writeFileSync(join(root, 'manifest.json'), manifest);
      for (const c of r.cases) {
        const parent = c.parent && r.cases.find(p => p.task === c.parent && p.mode === c.mode).attempts.at(-1);
        for (const [i,a] of c.attempts.entries()) {
          const dir = join(root, slot(c,i)), check = a.check;
          mkdirSync(dir);
          writeFileSync(join(dir, 'attempt.json'), json(a));
          for (const [file, hash] of Object.entries(a.evidence)) {
            if (Object.values(products).includes(file)) continue;
            assert.match(file, textFile);
            assert.equal(digest(journals[hash]), hash);
            writeFileSync(join(dir, file), journals[hash]);
            used.add(hash);
          }
          replay(c, i, parent, file => journals[a.evidence[file]], frozen);
          for (const sample of check.samples ?? []) {
            assert.equal(digest(Buffer.from(samples[sample.sha256], 'base64')), sample.sha256);
            sampled.add(sample.sha256);
          }
          if (!check.passed) continue;
          const key = name + '/' + c.task + '/' + c.mode;
          const files = deliveries[key] = {};
          mkdirSync(join(dir, 'project/build'), { recursive: true });
          for (const [kind,file] of Object.entries(products)) {
            const path = files[kind] = summary.deliveries[key][kind];
            assert.match(path, /^assets\/(1\.5b|7b)-t[1-4][abe]-(inventory|review)\.(rg|glb|mp4)$/);
            assert.ok(path.endsWith(file.slice(file.lastIndexOf('.'))));
            const bytes = read(path);
            assert.equal(digest(bytes), check[kind].sha256);
            writeFileSync(join(dir, file), bytes);
            if (kind === 'mp4' && !movies.has(path)) {
              if (media) decode(join(directory,path), video);
              movies.add(path);
            }
          }
          const ordered = frameHashes[check.mp4.frameDigest];
          assert.equal(ordered.length, 48);
          for (const hash of ordered) assert.match(hash, /^[a-f0-9]{64}$/);
          assert.equal(digest(ordered.join('')), check.mp4.frameDigest);
          assert.deepEqual(check.samples.map(s => s.frame), [0,12,24,36,46]);
          for (const s of check.samples) assert.equal(s.sha256, ordered[s.frame]);
          frames.add(check.mp4.frameDigest);
        }
      }
      summarizeStudy(r, { root });
    }
    assert.deepEqual(reports['1.5b'].protocol, reports['7b'].protocol);
    assert.equal(used.size, Object.keys(journals).length);
    assert.equal(sampled.size, Object.keys(samples).length);
    assert.equal(frames.size, Object.keys(frameHashes).length);
    const panels = sheets(reports, samples, read, null, digest);
    assert.deepEqual(summary, describe(reports, reference, deliveries, panels));
    return { models: models.length, journals: used.size, samples: sampled.size, deliveries: Object.keys(deliveries).length,
      movies: movies.size, replayed: Boolean(frozen), decoded: media };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2).filter(x => x !== '--media');
  assert.ok(!args.length || args.length === 2 && args[0] === '--engine', 'Use verify.mjs [--media] [--engine FROZEN_DIR]');
  console.log(await verify({ media: process.argv.includes('--media'), engine: args[1] }));
}
