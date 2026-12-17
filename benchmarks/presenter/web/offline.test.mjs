import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createGraphics } from '../../../src/graphics.mjs';
import { pngPixels } from '../../../src/png-input.mjs';
import { captionAt, readPack, withFrames } from './offline.mjs';
import { compileTake, deserialize, serialize } from './stream.mjs';
import { share } from './pair/share.mjs';
import { portrait } from './profile.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const line = 'One two.';
function fixture(t) {
  const directory = mkdtempSync(join(realpathSync(tmpdir()), 'webgl-portrait-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const points = [[-.32, .1, 0], [.32, .1, 0], [0, .44, 0]];
  const rest = [{ kind: 'solid', color: '#fee33b', size: [.64, .34, .001], center: [0, .27, 0],
    material: { roughness: .5, metallic: 0, emissive: '#000000' },
    polygons: [points], normals: [points.map(() => [0, 0, 1])],
    shapes: [{ name: 'jaw', moves: [[[0, 0, 0], [0, 0, 0], [0, .32, 0]]] }] }];
  const take = compileTake(createGraphics(), portrait.count, i => ({
    kind: 'scene3d', view: { mode: 'perspective', size: 38, eye: [.001 * i, 0, 3], target: [0, 0, 0] },
    light: { toSun: [0, 0, 1], sun: '#ffffff', sunStrength: 1, sky: '#ffffff', skyStrength: .3 },
    background: '#182944', objects: [{ id: 'face', scale: 1, position: [0, 0, 0], yaw: 0,
      morph: { rest, amounts: [['jaw', i / 120]] } }],
  }), { handheld: true });
  const voice = new Int16Array(480000);
  voice[84000] = -32678;
  voice[84001] = 1324;
  const packed = gzipSync(serialize({ ...take, line, fps: 24, sampleRate: 48000, voice }));
  const wav = Buffer.concat([Buffer.from('5249464624a60e0057415645666d7420100000000100020080bb000000ee0200040010006461746100a60e00', 'hex'),
    Buffer.from(voice.buffer)]);
  const cfg = { ...portrait, line, fingerprint: '0'.repeat(64), handheld: true, takeSha256: sha(packed),
    wavSha256: sha(wav), captions: [{ start: 125, end: 875, text: 'One' }, { start: 875, end: 1000, text: 'two.' }] };
  const save = changes => writeFileSync(join(directory, 'config.json'), JSON.stringify({ ...cfg, ...changes }));
  save({});
  writeFileSync(join(directory, 'take.bin'), packed);
  return { directory, wav, save };
}

test('packed frames keep stereo samples and use the live caption interval', t => {
  const { directory, wav, save } = fixture(t);
  const result = readPack(directory);
  assert.deepEqual(result.wav, wav);
  assert.deepEqual([2, 3, 20, 21, 23, 24].map(i => captionAt(result.source.captions, i)),
    ['', 'One', 'One', 'two.', 'two.', '']);
  for (const changes of [{ count: 119 }, { takeSha256: '0'.repeat(64) }, { wavSha256: '0'.repeat(64) },
    { line: 'Different.' }, { handheld: false }, { captions: [] }, { captions: [{ start: 0, end: 5001, text: line }] }]) {
    save(changes);
    assert.throws(() => readPack(directory));
  }
});

function pair(t) {
  const a = fixture(t), b = fixture(t);
  const players = [a, b].map(({ directory }, i) => {
    const read = name => readFileSync(join(directory, name));
    const cfg = JSON.parse(read('config.json'));
    const raw = gunzipSync(read('take.bin'));
    const take = deserialize(Uint8Array.from(raw).buffer);
    if (i) {
      cfg.line = take.line = 'Other words.';
      cfg.captions = [{ start: 500, end: 1100, text: take.line }];
      take.views[0].eye[1] = .05;
      take.voice[84001] = 77;
      b.wav.writeInt16LE(77, 44 + 2 * 84001);
      cfg.wavSha256 = sha(b.wav);
    }
    const bytes = gzipSync(serialize(take));
    return { bytes, config: { ...cfg, takeSha256: sha(bytes), portraitId: 'mara' } };
  });
  const { players: joined, identity } = share(players);
  const root = a.directory;
  const second = join(root, 'b');
  mkdirSync(second);
  writeFileSync(join(root, 'identity.bin'), identity);
  for (const [i, path] of [root, second].entries()) {
    writeFileSync(join(path, 'config.json'), JSON.stringify(joined[i].config));
    writeFileSync(join(path, 'take.bin'), joined[i].bytes);
  }
  return { root, second, players, joined, identity };
}

test('a shared page independently restores its own full take, camera, captions and voice', t => {
  const { root, second, players, joined } = pair(t);
  for (const i of [1, 0, 1]) {
    const { source, packed, wav } = readPack(i ? second : root);
    const expected = gunzipSync(players[i].bytes);
    assert.deepEqual(gunzipSync(packed), expected);
    assert.equal(source.rawSha256, sha(expected));
    assert.equal(source.transportSha256, sha(packed));
    assert.equal(source.takeSha256, sha(joined[i].bytes));
    assert.equal(source.shared.sourceSha256, sha(players[i].bytes));
    assert.deepEqual(source.shared, joined[i].config.shared);
    assert.deepEqual(source.captions, players[i].config.captions);
    assert.equal(sha(wav), players[i].config.wavSha256);
  }
});

test('reject redirected, swapped and mismatched shared portrait files', t => {
  const { root, second, players, joined, identity } = pair(t);
  const [{ config }, b] = joined;
  const write = changes => writeFileSync(join(root, 'config.json'), JSON.stringify({ ...config, ...changes }));
  for (const src of ['identity.bin', '../identity.bin', './/identity.bin', '../../identity.bin',
    './b/../identity.bin', './identity.bin?x', '/identity.bin', '..\\identity.bin', ['../identity.bin']]) {
    write({ shared: { ...config.shared, src } });
    assert.throws(() => readPack(root), /manifest/);
  }
  for (const changes of [{ portraitId: 'another' }, { shared: null },
    { shared: { ...config.shared, sourceSha256: sha(players[1].bytes) } },
    { shared: { ...config.shared, schema: 'mira.shared/2' } }]) {
    write(changes);
    assert.throws(() => readPack(root));
  }
  // The animation object may never replace the identity's actor or image tables.
  const motion = deserialize(Uint8Array.from(gunzipSync(joined[0].bytes)).buffer);
  motion.animation.images = [];
  const override = gzipSync(serialize(motion));
  write({ takeSha256: sha(override) });
  writeFileSync(join(root, 'take.bin'), override);
  assert.throws(() => readPack(root), /Mismatched/);
  write({ takeSha256: sha(b.bytes) });
  writeFileSync(join(root, 'take.bin'), b.bytes);
  assert.throws(() => readPack(root), /Mismatched/);
  writeFileSync(join(root, 'identity.bin'), identity.subarray(1));
  assert.throws(() => readPack(second), /identity checksum/);
});

test('only regular files in real site directories can supply the selected reading', {
  skip: process.platform === 'win32',
}, t => {
  const { root, second } = pair(t);
  const link = join(root, 'redirect');
  symlinkSync(second, link, 'dir');
  assert.throws(() => readPack(link), /symlink/);
  for (const path of [join(second, 'config.json'), join(second, 'take.bin'), join(root, 'identity.bin')]) {
    renameSync(path, path + '.real');
    symlinkSync(path + '.real', path);
    assert.throws(() => readPack(second), /symlink/);
    rmSync(path);
    renameSync(path + '.real', path);
  }
  truncateSync(join(second, 'config.json'), 128 * 1024 + 1);
  assert.throws(() => readPack(second), /size/);
  assert.ok(readPack(root).packed.length);
  rmSync(join(root, 'identity.bin'));
  mkdirSync(join(root, 'identity.bin'));
  assert.throws(() => readPack(root), /regular/);
});

test('malformed array descriptors cannot alias or grow the packed payload', t => {
  const { directory, save } = fixture(t);
  const file = join(directory, 'take.bin');
  const raw = gunzipSync(readFileSync(file));
  const end = 4 + raw.readUInt32LE(0);
  const header = raw.toString('utf8', 4, end);
  for (const bad of [header.replace('"at":0', '"at":4'), header.replace('Int16Array', 'Int32Array'),
    header.replace('"count":480000', '"count":980000')]) {
    assert.notEqual(header, bad);
    const altered = gzipSync(Buffer.concat([raw.subarray(0, 4), Buffer.from(bad), raw.subarray(end)]));
    writeFileSync(file, altered);
    save({ takeSha256: sha(altered) });
    assert.throws(() => readPack(directory), /packed array/);
  }
});

test('the renderer rejects oversized frames and cancelled sessions before opening a page', async () => {
  for (const width of [0, 270.25, 800, 1082, 2160]) {
    await assert.rejects(withFrames(null, '', { width }), /9:16/);
  }
  await assert.rejects(withFrames(null, '', { signal: AbortSignal.abort() }), { name: 'AbortError' });
});

test('offline WebGL2 emits upright opaque PNGs on shuffled seeks', {
  skip: !process.env.RIFFGLASS_CHROME,
}, async t => {
  const { directory } = fixture(t);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true, executablePath: process.env.RIFFGLASS_CHROME,
    timeout: 180000, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--disable-background-networking',
      '--disable-component-update', '--disable-crash-reporter', '--disable-dev-shm-usage', '--no-first-run',
      '--host-resolver-rules=MAP * ~NOTFOUND',
      ...(process.env.PRESENTER_LOW_MEMORY === '1' ? ['--single-process', '--no-zygote', '--in-process-gpu'] : [])] });
  t.after(() => browser.close());
  await withFrames(browser, directory, { width: 90 }, async ({ renderer, frame }) => {
    assert.ok(renderer.samples > 0 && !renderer.alpha);
    assert.equal(renderer.colorSpace, 'srgb');
    for (const i of [-1, 24.1, 120]) await assert.rejects(frame(i), /frame/);
    const first = frame(21);
    await assert.rejects(frame(51), /one frame/);
    const a = await first;
    const b = await frame(119);
    const c = await frame(21);
    assert.equal(a.sample, 42000);
    assert.equal(a.caption, 'two.');
    assert.equal(b.caption, '');
    assert.equal(a.sha256, c.sha256);
    assert.notEqual(a.sha256, b.sha256);
    const rgba = pngPixels(a.png, 90, 160);
    assert.equal(sha(rgba), a.rgbaSha256);
    // All three vertices project above the horizon. Detect upside-down readback.
    let foreground = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i] === 0x18) continue;
      assert.ok(i < rgba.length / 2);
      foreground++;
    }
    assert.ok(foreground > 100);
    assert.deepEqual([...rgba.subarray(-4)], [0x18, 0x29, 0x44, 255]);
  });
});
