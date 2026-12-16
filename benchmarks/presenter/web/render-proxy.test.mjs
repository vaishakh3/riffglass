import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openProject, version } from '../../../src/api.mjs';
import { cachedFrame, renderProxy } from './render-proxy.mjs';
import { encodeMovie, soundWav, verifyMovie } from './movie.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const media = { skip: process.env.RIFFGLASS_MEDIA_TEST !== '1', timeout: 90000 };
function scratch(t) {
  const folder = mkdtempSync(join(tmpdir(), 'presenter proxy '));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

function fixture(t) {
  const root = scratch(t);
  writeFileSync(join(root, 'riffglass.json'), JSON.stringify({ format: 1, entry: 'main.rg' }));
  writeFileSync(join(root, 'riffglass.lock.json'), JSON.stringify({ format: 1, toolchain: version, dependencies: [] }));
  writeFileSync(join(root, 'main.rg'), [
    'sound Bell = tone(540, 0.105s)',
    'video Cards {',
    '    sequence [card("A", "1", 0.125s), card("B", "2", 0.125s).score(Bell, pan = -0.5)]',
    '}',
    'export Cards to "cards.mp4" at 24fps',
  ].join('\n'));
  const film = openProject(root).film('Cards');
  const posters = [0, 3];
  const data = {
    directory: join(root, 'new delivery'), name: 'cards', target: 'Cards', renderer: { backend: 'software' },
    width: 72, height: 128, frames: film.frames, fps: film.fps, wav: soundWav(film), posters,
    png: index => film.framePng(index, 72, 128, { spatial: 2 }),
  };
  return { film, data, root };
}

test('native proxy requires a five-second 24 fps take and preserves SDK sample codes', async t => {
  const { film, data } = fixture(t);
  await assert.rejects(renderProxy(film, data.directory), /five-second/);
  const audio = film.sound(48000);
  assert.equal(data.wav.length, 44 + 12000 * 4);
  for (let i = 0; i < 12000; i++) {
    assert.equal(data.wav.readInt16LE(44 + i * 4), audio.left[i] * 32768);
    assert.equal(data.wav.readInt16LE(46 + i * 4), audio.right[i] * 32768);
  }
  await assert.rejects(encodeMovie({ ...data, posters: [-1, 0] }), /poster/);
  await assert.rejects(encodeMovie({ ...data, posters: [1, 1] }), /poster/);
  await assert.rejects(encodeMovie({ ...data, wav: data.wav.subarray(0, -4) }), /WAV/);
  const silent = Buffer.from(data.wav);
  silent.fill(0, 44);
  await assert.rejects(encodeMovie({ ...data, wav: silent }), /silent/);
  await assert.rejects(encodeMovie({ ...data, signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.ok(!existsSync(data.directory));
});

test('cached source packets are reused only after checking their SHA-256', t => {
  const { data } = fixture(t);
  const cache = scratch(t);
  const first = cachedFrame(cache, 2, () => data.png(2));
  assert.equal(first.cached, false);
  const next = cachedFrame(cache, 2, () => assert.fail('unnecessary redraw'));
  assert.equal(next.cached, true);
  assert.equal(hash(first.png), hash(next.png));
  const file = join(cache, readdirSync(cache)[0]);
  const damaged = readFileSync(file);
  damaged[damaged.length - 3] ^= 1;
  writeFileSync(file, damaged);
  assert.equal(cachedFrame(cache, 2, () => first.png).cached, false);
});

test('streamed source hashes, lost frames, decode, posters and refusal to overwrite', media, async t => {
  const { data, root } = fixture(t);
  const seen = [];
  const movie = await encodeMovie({ ...data, onFrame: row => seen.push(row) });
  const { video, audio } = movie.verification;
  assert.deepEqual(seen.map(row => row.frame), [0, 1, 2, 3, 4, 5]);
  assert.equal(movie.frameDigest, hash(seen.map(row => row.sha256).join('')));
  assert.notEqual(seen[0].sha256, seen[3].sha256);
  assert.equal(video.frames, 6);
  assert.equal(video.color, 'bt709');
  assert.equal(video.pixelFormat, 'yuv420p');
  assert.equal(audio.comparedSamples, 12000);
  assert.ok(audio.snrDb > 10);
  const still = join(movie.directory, 'posters', '0003.png');
  assert.equal(hash(readFileSync(still)), hash(data.png(3)));
  await assert.rejects(encodeMovie(data), /new output/);
  writeFileSync(still, data.png(0));
  await assert.rejects(verifyMovie(movie.directory, 'cards'), /Poster checksum/);
  const before = readdirSync(root);
  const failed = { ...data, directory: join(root, 'failed') };
  await assert.rejects(encodeMovie({ ...failed, png(i) {
    if (i === 2) throw Error('injected frame failure');
    return data.png(i);
  } }), /injected frame failure/);
  await assert.rejects(encodeMovie({ ...failed, png: () => Buffer.alloc(11) }), /PNG/);
  const ctrl = new AbortController();
  await assert.rejects(encodeMovie({ ...failed, signal: ctrl.signal, onFrame: () => ctrl.abort() }), { name: 'AbortError' });
  assert.deepEqual(readdirSync(root), before);
});
