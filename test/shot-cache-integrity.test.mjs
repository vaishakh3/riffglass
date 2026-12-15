import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { composeModel, openProject } from 'riffglass';
import { initializeProject } from '../src/templates.mjs';

const options = { size: '96x64', pngOnly: true };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function source({ angle = 8, hold = 0.5, background = '#1d2f39' } = {}) {
  return composeModel({
    fps: 4, aspect: 1.5, background,
    parts: [
      { id: 'case', shape: 'box', size: [0.6, 0.38, 0.12], at: [0, 0, 0], color: '#116677' },
      { id: 'button', shape: 'box', size: [0.08, 0.07, 0.04], at: [0.14, -0.05, 0.08], color: '#eeb232' },
    ],
    shots: [
      { id: 'wide', duration: 0.5, start: -59, yaw: 68 },
      { id: 'detail', part: 'button', duration: hold, start: 17, yaw: -30, elevation: angle },
      { id: 'close', duration: 0.5, start: 60, yaw: -48, elevation: -12 },
    ],
  });
}

const revised = { angle: -21 };

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-shot-cache-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const cache = join(root, 'build', '_frames');
  return {
    root,
    index() {
      const files = readdirSync(cache).filter(f => /^[a-f0-9]{24}\.shots\.json$/.test(f));
      assert.equal(files.length, 1, 'Expected one shot index for this export and profile.');
      return join(cache, files[0]);
    },
    set(change) {
      writeFileSync(join(root, 'main.rg'), source(change));
      return openProject(root).film('Film');
    },
  };
}

const frame = (root, run, i) => join(root, run.sequence, 'frame-' + String(i).padStart(6, '0') + '.png');

// Independently read every published checkpoint and verify the ordered proof.
// The normal delivery cache key and manifest must survive a change of render history.
function proof(root, run) {
  const frames = Array.from({ length: run.frames }, (_, i) => {
    const path = frame(root, run, i);
    const hash = sha(readFileSync(path));
    assert.equal(readFileSync(path + '.sha256', 'utf8'), hash);
    return hash;
  });
  assert.equal(sha(frames.join('')), run.frameDigest);
  const bytes = readFileSync(join(root, run.manifest)), manifest = JSON.parse(bytes);
  assert.equal(manifest.profile.frameDigest, run.frameDigest);
  assert.equal(manifest.profile.sequence, run.sequence);
  assert.equal(manifest.profile.cacheKey, run.cacheKey);
  const wav = readFileSync(join(root, run.audio));
  assert.deepEqual(manifest.outputs[run.audio.slice('build/'.length)], { size: wav.length, sha256: sha(wav) });
  return { frames, manifest: sha(bytes), audio: sha(wav) };
}

function compareFresh(t, root, run, change) {
  const clean = fixture(t);
  const fresh = clean.set(change).deliver(options);
  assert.equal(fresh.reusedFrames, 0);
  assert.deepEqual(proof(root, run), proof(clean.root, fresh));
}

test('camera and timing edits keep verified frames, ordered proofs and WAV identical to a clean delivery', t => {
  const { root, set, index } = fixture(t);
  const first = set().deliver(options);
  const path = index();
  assert.equal(first.reusedFrames, 0);
  const before = proof(root, first);
  assert.equal(new Set(before.frames).size, 6);
  const film = set(revised);
  const edited = film.deliver(options);
  const after = proof(root, edited);
  assert.deepEqual(after.frames.map((digest, i) => digest !== before.frames[i]), [false, false, true, true, false, false]);
  compareFresh(t, root, edited, revised);
  assert.notEqual(edited.sequence, first.sequence);
  assert.deepEqual([edited.reusedFrames, edited.reusedFromRevision, edited.reusedDelivery], [4, 4, false]);
  const warm = film.deliver(options);
  assert.deepEqual([warm.reusedFrames, warm.reusedFromRevision, warm.reusedDelivery], [6, undefined, true]);
  const longer = { angle: 25, hold: 0.75 };
  const shifted = set(longer).deliver(options);
  assert.deepEqual([shifted.frames, shifted.reusedFrames, shifted.reusedFromRevision], [7, 4, 4]);
  assert.deepEqual(proof(root, shifted).frames.slice(5), before.frames.slice(4));
  const prior = proof(root, shifted);
  assert.equal(index(), path);
  // A later in-place change to a donor cannot rewrite a frame already checked out.
  writeFileSync(frame(root, edited, 4), 'damaged');
  assert.deepEqual(proof(root, shifted), prior);
  compareFresh(t, root, shifted, longer);
});

test('the donor, its sidecar and the recorded digest must agree separately on each frame', t => {
  const { root, set } = fixture(t);
  const first = set().deliver(options);
  const other = readFileSync(frame(root, first, 2));
  writeFileSync(frame(root, first, 0), other); // Stale sidecar.
  rmSync(frame(root, first, 1) + '.sha256'); // Missing sidecar.
  writeFileSync(frame(root, first, 4), other);
  writeFileSync(frame(root, first, 4) + '.sha256', sha(other)); // Pair agrees, previous proof disagrees.
  const edited = set(revised).deliver(options);
  compareFresh(t, root, edited, revised);
  assert.deepEqual([edited.reusedFrames, edited.reusedFromRevision], [1, 1]); // Only frame 5.
  assert.deepEqual(readFileSync(frame(root, first, 4)), other);
});

test('a local replacement accepted on resume cannot become the source of a future edit', t => {
  const { root, set, index } = fixture(t);
  const film = set(), first = film.deliver(options);
  const previous = readFileSync(index());
  const other = readFileSync(frame(root, first, 1));
  writeFileSync(frame(root, first, 0), other);
  writeFileSync(frame(root, first, 0) + '.sha256', sha(other));
  const warm = film.deliver(options);
  assert.equal(warm.reusedFrames, 6);
  assert.notEqual(warm.frameDigest, first.frameDigest);
  assert.deepEqual(readFileSync(index()), previous);
  const edited = set(revised).deliver(options);
  compareFresh(t, root, edited, revised);
  assert.equal(edited.reusedFromRevision, 3);
});

test('a partial render cannot replace proof or authorize an unproven local frame', t => {
  const { root, set, index } = fixture(t);
  set().deliver(options);
  const previous = readFileSync(index());
  const film = set(revised);
  const partial = film.deliver({ ...options, frame: 2 });
  assert.equal(partial.reusedFrames, 0);
  assert.deepEqual(readFileSync(index()), previous);
  const completed = film.deliver(options);
  compareFresh(t, root, completed, revised);
  assert.deepEqual([completed.reusedFrames, completed.reusedFromRevision], [5, 4]);
  assert.deepEqual(readFileSync(index()), previous);
});

test('failure to write a current PNG leaves the earlier proof and master intact', t => {
  const { root, set, index } = fixture(t);
  const first = set().deliver(options);
  const previous = readFileSync(index()), original = proof(root, first);
  const clean = fixture(t);
  const fresh = clean.set(revised).deliver(options);
  // A directory at the normal PNG path blocks publication even for a valid donor.
  const blocked = frame(root, fresh, 1);
  mkdirSync(blocked, { recursive: true });
  const film = set(revised);
  assert.throws(() => film.deliver(options), error =>
    ['EISDIR', 'ENOTDIR', 'EEXIST', 'EACCES', 'EPERM', 'EBUSY', 'RG401'].includes(error.code));
  assert.deepEqual(readFileSync(index()), previous);
  assert.deepEqual(proof(root, first), original);
  rmSync(blocked, { recursive: true });
  const recovered = film.deliver(options);
  assert.deepEqual(proof(root, recovered), proof(clean.root, fresh));
});

test('invalid, oversized and non-file indexes safely miss without changing the delivery', t => {
  for (const damage of ['truncated', 'wrong type', 'oversized', 'directory']) {
    const { root, set, index } = fixture(t);
    set().deliver(options);
    const path = index();
    if (damage === 'truncated') writeFileSync(path, '{"incomplete":');
    if (damage === 'wrong type') writeFileSync(path, '{"shots":["no"],"frames":1,"sequence":false}');
    if (damage === 'oversized') {
      const original = readFileSync(path);
      // Valid JSON and unchanged keys. A lookup must decline the file by size.
      writeFileSync(path, Buffer.concat([original, Buffer.alloc(3 * 1024 * 1024, 32)]));
    }
    if (damage === 'directory') {
      rmSync(path);
      mkdirSync(path); // An optional proof cannot be written here either.
    }
    const edited = set(revised).deliver(options);
    assert.equal(edited.reusedFrames, 0, damage);
    compareFresh(t, root, edited, revised);
    if (damage === 'directory') assert.deepEqual(readdirSync(path), []);
  }
});

test('a valid index from a different picture size cannot authorize a cache hit', t => {
  const { root, set, index } = fixture(t);
  const film = set();
  film.deliver(options);
  const destination = index();
  const other = film.deliver({ ...options, size: '128x72' });
  const cache = join(root, 'build', '_frames');
  const path = readdirSync(cache).map(name => join(cache, name))
    .find(file => file.endsWith('.shots.json') && file !== destination);
  writeFileSync(destination, readFileSync(path));
  const edited = set(revised).deliver(options);
  assert.equal(edited.reusedFrames, 0);
  assert.notEqual(edited.sequence, other.sequence);
  compareFresh(t, root, edited, revised);
});

test('a link to an identical project file cannot substitute for the index or a donor', {
  skip: process.platform === 'win32',
}, t => {
  for (const kind of ['index', 'png', 'digest']) {
    const { root, set, index } = fixture(t);
    const first = set().deliver(options);
    const path = kind === 'index' ? index() : frame(root, first, 0) + (kind === 'png' ? '' : '.sha256');
    const original = readFileSync(path), copy = join(root, 'copy');
    renameSync(path, copy);
    symlinkSync(copy, path);
    const edited = set(revised).deliver(options);
    assert.equal(edited.reusedFrames, kind === 'index' ? 0 : 3, kind);
    assert.deepEqual(readFileSync(copy), original);
    compareFresh(t, root, edited, revised);
  }
});

test('the full request still pays the frame budget and a changed shared backdrop misses every shot', t => {
  const { root, set, index } = fixture(t);
  const first = set().deliver(options);
  const previous = proof(root, first);
  const snapshot = readFileSync(index());
  const film = set(revised);
  assert.throws(() => film.deliver({ ...options, budget: { frames: 5 } }), { code: 'RG442' });
  assert.deepEqual(readFileSync(index()), snapshot);
  assert.deepEqual(proof(root, first), previous);
  const changed = { background: '#be2961' };
  const run = set(changed).deliver(options);
  assert.deepEqual([run.reusedFrames, run.reusedFromRevision], [0, undefined]);
  compareFresh(t, root, run, changed);
});

test('reordering named shots follows the name and local clock through a transitive import', t => {
  const { root } = fixture(t);
  const body = source().replace('elevation = elevation_detail', 'elevation = tip(elevation_detail)');
  assert.ok(body.includes('tip('));
  const render = (program, amount) => {
    writeFileSync(join(root, 'main.rg'), 'use "view.rg"\n' + program);
    writeFileSync(join(root, 'view.rg'), 'use "adjust.rg"\npub fn tip(a: Angle) -> Angle { return a + tilt() }\n');
    writeFileSync(join(root, 'adjust.rg'), `pub fn tilt() -> Angle { return ${amount}deg }\n`);
    const film = openProject(root).film('Film');
    const run = film.deliver(options);
    const { frames } = proof(root, run);
    for (const [i, digest] of frames.entries()) assert.equal(digest, sha(film.framePng(i, 96, 64)));
    return [frames, run.reusedFromRevision];
  };
  const moved = body.replace('[shot_wide, shot_detail, shot_close]', '[shot_detail, shot_close, shot_wide]');
  assert.notEqual(moved, body);
  const [original] = render(body, 0);
  const [reordered, all] = render(moved, 0);
  assert.deepEqual(reordered, [...original.slice(2), ...original.slice(0, 2)]);
  assert.equal(all, 6);
  const [changed, outer] = render(moved, 15);
  assert.notDeepEqual(changed.slice(0, 2), reordered.slice(0, 2));
  assert.deepEqual(changed.slice(2), reordered.slice(2));
  assert.equal(outer, 4);
});

test('a computed sequence or unnamed clip uses only ordinary resume', t => {
  for (const transform of [
    body => body.replace('video Film { sequence [shot_wide, shot_detail, shot_close] }',
      'const cuts = [shot_wide, shot_detail, shot_close]\nvideo Film { sequence cuts }'),
    body => body.replace('.shot("wide")', ''),
  ]) {
    const { root } = fixture(t);
    for (const change of [{}, revised]) {
      const text = transform(source(change));
      assert.notEqual(text, source(change));
      writeFileSync(join(root, 'main.rg'), text);
      const film = openProject(root).film('Film');
      assert.equal(film.deliver(options).reusedFrames, 0);
      assert.equal(film.deliver(options).reusedFrames, 6);
      assert.deepEqual(readdirSync(join(root, 'build', '_frames')).filter(f => f.endsWith('.shots.json')), []);
    }
  }
});
