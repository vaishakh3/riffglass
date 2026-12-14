import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { crc32, deflateSync } from 'node:zlib';
import { openProject } from 'riffglass';
import { initializeProject } from '../src/templates.mjs';
import { frameInput } from '../src/frame-input.mjs';

function studio(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-renderer-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'motion');
  writeFileSync(join(root, 'main.rg'), `sound Bell = tone(540, 0.45s)
video Pair {
    sequence [
        card("One", "Act I", 0.5s).shot("one"),
        card("Two", "Act II", 0.5s).score(Bell, pan = -1).shot("two")
    ]
}
export Pair to "film/pair.mp4" at 4fps
`);
  const film = openProject(root).film('Pair');
  const frame = ({ index, width, height }) => index % 2 ? film.frame(index, width, height) : film.framePng(index, width, height);
  return { film, root, settings: { frame, key: 'paired/1', size: '128x72', pngOnly: true } };
}

test('a custom film renderer keeps verified checkpoints across cancellation and shuffled completion', async t => {
  const { film, root, settings } = studio(t);
  const stop = new AbortController();
  const history = [];
  const order = [3, 0, 2, 1];
  await assert.rejects(film.deliverWith({ ...settings, order, signal: stop.signal, progress: event => {
    history.push(event);
    order.reverse(); // cannot change the in-flight order
    if (event.completed === 2) stop.abort();
  } }), { name: 'AbortError' });
  assert.deepEqual(history.map(({ index, time, seconds }) => [index, time, seconds]), [[3, '3/4', 0.75], [0, '0', 0]]);
  assert.equal(history[0].total, 4);
  const done = [];
  const result = await film.deliverWith({ ...settings, frame: async request => {
    done.push(request.index);
    return settings.frame(request);
  }, progress: event => { history.push(event); } });
  assert.deepEqual(done, [1, 2]);
  assert.deepEqual(history.slice(2).map(event => event.reused), [true, false, false, true]);
  assert.equal(result.reusedFrames, 2);
  assert.equal(result.reusedDelivery, false);
  assert.match(result.sequence, /^build\/_frames\/[a-f0-9]{24}$/);
  assert.match(result.audio, /^build\/film\/pair\.custom-[a-f0-9]{24}\.128x72\.wav$/);
  assert.equal(result.output, undefined);
  const native = film.deliver({ audioOnly: true });
  assert.deepEqual(readFileSync(join(root, result.audio)), readFileSync(join(root, native.output)));
  const again = await film.deliverWith({ ...settings, order, frame: () => assert.fail('checkpoint missed') });
  assert.ok(again.reusedDelivery);
  assert.equal(again.reusedFrames, 4);
  assert.equal(result.frameDigest, again.frameDigest);
  const revised = await film.deliverWith({ ...settings, key: 'paired/2' });
  assert.equal(revised.reusedFrames, 0);
  assert.notEqual(revised.sequence, result.sequence);
  assert.notEqual(revised.audio, result.audio);
  assert.equal(result.frameDigest, revised.frameDigest);
  // Recovered pictures can differ. An old movie must never be reused
  // just because the renderer has the same settings.
  writeFileSync(join(root, result.sequence, 'frame-000001.png'), 'broken');
  const repaired = await film.deliverWith({ ...settings, frame: request => {
    assert.equal(request.index, 1);
    return film.frame(3, request.width, request.height);
  } });
  assert.equal(repaired.reusedFrames, 3);
  assert.notEqual(repaired.frameDigest, result.frameDigest);
  assert.equal(repaired.reusedDelivery, false);
});

test('custom shots request absolute frame numbers and refuse invalid ranges and competing deliveries', async t => {
  const { film, settings, root } = studio(t);
  for (const order of [[0, 1], [2, 2], [], [3, 2, 1], [2, 3.5], Array(2)]) {
    await assert.rejects(film.deliverWith({ ...settings, shot: 'two', order }), { code: 'RG405' });
  }
  for (const option of [{ key: ' ' }, { frame: 0 }, { loudness: NaN }, { size: '31x32' }, { progress: 12 }]) {
    await assert.rejects(film.deliverWith({ ...settings, ...option }), { code: 'RG405' });
  }
  const shot = await film.deliverWith({ ...settings, shot: 'two', order: [3, 2], frame: async request => {
    await assert.rejects(film.deliverWith(settings), /already running/);
    assert.ok(request.index === 3 || request.index === 2);
    return settings.frame(request);
  } });
  assert.equal(shot.reusedFrames, 0);
  assert.deepEqual(shot.range, [2, 4]);
  assert.equal(readFileSync(join(root, shot.audio)).length, 44 + 24000 * 4);
  const filmResult = await film.deliverWith(settings);
  assert.equal(filmResult.reusedFrames, 2);
  assert.notEqual(filmResult.audio, shot.audio);
});

test('a failed callback releases the render and bad PNGs never become checkpoints', async t => {
  const { film, settings } = studio(t);
  const good = film.framePng(0, 128, 72);
  const bad = Buffer.from(good);
  bad[bad.length - 13] ^= 1;
  const badPixels = film.frame(0, 96, 68);
  for (const data of [null, {}, badPixels, { ...badPixels, width: 128, height: 72 }, Buffer.from('abc'), bad,
    good.subarray(0, good.length - 2), Buffer.concat([good, good]), film.framePng(1, 64, 64)]) {
    await assert.rejects(film.deliverWith({ ...settings, frame: () => data }), { code: 'RG405', message: /Frame 0/ });
  }
  await assert.rejects(film.deliverWith({ ...settings, frame: async () => { throw new Error('unavailable'); } }), /unavailable/);
  assert.equal((await film.deliverWith(settings)).reusedFrames, 0);
});

test('PNG validation checks the complete stream and individual scanline filters after CRC', () => {
  const chunk = (tag, data) => {
    const block = Buffer.alloc(data.length + 12);
    block.writeUInt32BE(data.length);
    block.write(tag, 4);
    data.copy(block, 8);
    block.writeUInt32BE(crc32(block.subarray(4, -4)), block.length - 4);
    return block;
  };
  const png = data => Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.from('00000001000000010802000000', 'hex')),
    chunk('IDAT', data), chunk('IEND', Buffer.alloc(0))]);
  const request = { width: 1, height: 1, index: 0 };
  const good = deflateSync(Buffer.from([0, 255, 0, 0]));
  assert.deepEqual(frameInput(png(good), request), png(good));
  for (const stream of [Buffer.from('x'), Buffer.concat([good, good]), deflateSync(Buffer.from([5, 0, 0, 0])),
    deflateSync(Buffer.alloc(3)), deflateSync(Buffer.alloc(5)), deflateSync(Buffer.alloc(99999))]) {
    assert.throws(() => frameInput(png(stream), request), { code: 'RG405' });
  }
});

test('custom MP4s retain stereo, BT.709, frame order and a linear black backdrop', {
  skip: !process.env.RIFFGLASS_MEDIA_TEST,
}, async t => {
  const { film, settings, root } = studio(t);
  const result = await film.deliverWith({ ...settings, pngOnly: false, order: [3, 1, 0, 2], frame: ({ index, width, height }) => {
    const pixels = new Uint8Array(width * height * 4).fill(255);
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = [0, 64, 128, 255][index];
    return { width, height, pixels };
  } });
  const movie = join(root, result.output);
  const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', movie]));
  const [video, audio] = streams;
  assert.deepEqual([video.color_transfer, video.nb_frames, audio.channels, Number(audio.duration_ts)], ['bt709', '4', 2, 48000]);
  const bytes = execFileSync('ffmpeg', ['-v', 'error', '-i', movie, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  const observed = Array.from({ length: 4 }, (_, i) => bytes[i * 128 * 72 * 3 + 500]);
  for (const [index, expected] of [0, 125, 180, 255].entries()) assert.ok(Math.abs(observed[index] - expected) <= 5, observed.join(','));
});

test('MP4 delivery checks the PNG packets FFmpeg actually read and preserves the previous master', {
  skip: !process.env.RIFFGLASS_MEDIA_TEST,
}, async t => {
  const { root, film, settings } = studio(t);
  const options = { ...settings, shot: 'two', pngOnly: false };
  const good = await film.deliverWith(options);
  const old = [good.output, good.audio, good.manifest].map(path => [join(root, path), readFileSync(join(root, path))]);
  const path = join(root, good.sequence, 'frame-000003.png');
  const swapped = film.framePng(0, 128, 72);
  assert.notDeepEqual(swapped, readFileSync(path));
  for (const failure of ['swap', 'truncate', 'missing']) {
    // Invalidate the delivery cache but let both pictures pass their initial checks.
    await assert.rejects(film.deliverWith({ ...options, loudness: -18, progress({ completed, total, reused }) {
      assert.ok(reused);
      if (completed !== total) return;
      if (failure === 'missing') rmSync(path);
      else writeFileSync(path, failure === 'swap' ? swapped : swapped.subarray(0, 16));
    } }), { code: 'RG407', ...(failure === 'swap' && { message: /Frame 3 changed/ }) });
    for (const [name, contents] of old) assert.deepEqual(readFileSync(name), contents);
    const restored = await film.deliverWith(options);
    assert.equal(restored.reusedFrames, 1);
    assert.equal(restored.reusedDelivery, true);
  }
});
