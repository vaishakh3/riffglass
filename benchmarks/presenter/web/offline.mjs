// Read the packer's data, never the site's scripts or attached videos.
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { deflateSync, gunzipSync, gzipSync } from 'node:zlib';
import { createGlb } from '../../../src/glb.mjs';
import { deserialize, serialize } from './stream.mjs';
import { assemble, schema } from './pair/shared.mjs';
import { portrait } from './profile.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const { png } = createGlb({ Buffer, deflate: bytes => deflateSync(bytes, { level: 3 }) });
const { width, height, count, fps } = portrait;
const rate = 48000;
const samples = rate * count / fps;
const origin = 'http://127.0.0.1:15239/';
const block = 512 * 1024;
function need(ok, message) {
  if (!ok) throw Error(message);
}

const compressedLimit = 32 << 20, rawLimit = 64 << 20;
const digest = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);

// Fixed local paths only. Read a bounded regular file through one descriptor.
// Reject links in parent directories too, including a redirected b/ page.
function read(path, limit) {
  const before = lstatSync(path);
  need(before.isFile() && realpathSync(path) === path, 'Expected a regular local presenter file without symlinks.');
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const s = fstatSync(fd);
    need(s.isFile() && s.dev === before.dev && s.ino === before.ino && s.size > 0 && s.size <= limit,
      'Unexpected packed file or size.');
    const bytes = Buffer.allocUnsafe(s.size);
    for (let i = 0; i < bytes.length;) {
      const n = readSync(fd, bytes, i, bytes.length - i, i);
      need(n, 'Truncated presenter file.');
      i += n;
    }
    need(fstatSync(fd).size === s.size, 'Presenter file changed during read.');
    return bytes;
  } finally { closeSync(fd); }
}

// Validate the wire layout before deserialize creates any views. A corrupt
// offset must not alias other buffers or amplify memory use when rejoining.
const sizes = { Float32Array: 4, Uint8Array: 1, Uint16Array: 2, Uint32Array: 4, Int16Array: 2 };
function decode(raw) {
  need(raw.length >= 4, 'Missing take header.');
  const n = raw.readUInt32LE(0), start = 4 + Math.ceil(n / 4) * 4;
  need(n > 0 && n <= (4 << 20) && start <= raw.length, 'Unexpected take header size.');
  let cursor = 0;
  JSON.parse(raw.toString('utf8', 4, n + 4), (_, v) => {
    if (v && Object.hasOwn(v, 'arrayType')) {
      const { arrayType, at, count } = v;
      need(typeof arrayType === 'string' && Object.hasOwn(sizes, arrayType) && at === cursor &&
        Number.isSafeInteger(count) && count >= 0 && count <= rawLimit, 'Invalid packed array.');
      cursor += Math.ceil(count * sizes[arrayType] / 4) * 4;
      need(start + cursor <= raw.length, 'Truncated packed array.');
    }
    return v;
  });
  need(start + cursor === raw.length, 'Unexpected take payload size.');
  return deserialize(raw.byteOffset === 0 && raw.byteLength === raw.buffer.byteLength ? raw.buffer :
    raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
}

// Join just the selected reading. Its facial and oral bindings belong to
// its own animation, even when the rest mesh is byte-identical.
function performanceData(site, cfg) {
  const { shared, takeSha256, portraitId } = cfg;
  const bytes = read(join(site, 'take.bin'), compressedLimit);
  need(hash(bytes) === takeSha256, 'Packed take checksum mismatch.');
  if (shared === undefined) {
    const raw = gunzipSync(bytes, { maxOutputLength: rawLimit });
    return { packed: bytes, take: decode(raw), raw };
  }
  const second = shared?.src === '../identity.bin' && basename(site) === 'b';
  need(shared?.schema === schema && (shared.src === './identity.bin' || second) &&
    digest(shared.sha256) && digest(shared.sourceSha256) &&
    typeof portraitId === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(portraitId), 'Invalid shared portrait manifest.');
  const model = read(join(second ? dirname(site) : site, 'identity.bin'), compressedLimit);
  need(hash(model) === shared.sha256, 'Packed identity checksum mismatch.');
  const track = gunzipSync(bytes, { maxOutputLength: rawLimit });
  need(track.length < rawLimit, 'No space left for portrait data.');
  const motion = decode(track);
  const identity = decode(gunzipSync(model, { maxOutputLength: rawLimit - track.length }));
  need(identity.portraitId === portraitId && motion.identitySha256 === shared.sha256 &&
    motion.sourceSha256 === shared.sourceSha256 && motion.animation?.line === cfg.line &&
    !Object.hasOwn(motion.animation, 'actors') && !Object.hasOwn(motion.animation, 'images'),
    'Mismatched portrait and performance.');
  need(Array.isArray(identity.actors) && identity.actors.length <= 256, 'Unexpected shared cast.');
  const take = assemble(identity, motion);
  const raw = serialize(take);
  need(raw.length <= rawLimit && new DataView(raw.buffer, raw.byteOffset).getUint32(0, true) <= (4 << 20),
    'Joined performance exceeds size limit.');
  const packed = gzipSync(raw, { level: 4 });
  need(packed.length <= compressedLimit, 'Joined gzip exceeds size limit.');
  return { packed, take, raw };
}

// Preserve the mixed samples. The WAV layout matches mixWav exactly.
function audio(voice) {
  const wav = Buffer.alloc(44 + samples * 4);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples * 4, 40);
  Buffer.from(voice.buffer, voice.byteOffset, voice.byteLength).copy(wav, 44);
  return wav;
}

export function readPack(site) {
  site = resolve(site);
  const metadata = read(join(site, 'config.json'), 128 * 1024);
  const cfg = JSON.parse(metadata);
  const { takeSha256, wavSha256, fingerprint, line, captions = [] } = cfg;
  need(cfg.width === width && cfg.height === height && cfg.count === count && cfg.fps === fps &&
    typeof line === 'string' && line.trim() && digest(fingerprint), 'Unexpected presenter profile.');
  const { packed, take, raw } = performanceData(site, cfg);
  need(Array.isArray(take.actors) && take.actors.length > 0 && take.actors.length <= 256 &&
    Array.isArray(take.images) && take.images.every(img =>
      Number.isInteger(img.width) && Number.isInteger(img.height) && img.width > 0 && img.height > 0 &&
      img.decoded instanceof Uint8Array && img.decoded.length === img.width * img.height * 4) &&
    take.actors.every(({ names, table, data }) =>
      Array.isArray(names) && names.length <= 8 && data?.vertices instanceof Float32Array &&
      Number.isInteger(data.stride) && data.stride > 0 && data.vertices.length % data.stride === 0 &&
      (data.indices instanceof Uint16Array || data.indices instanceof Uint32Array) &&
      (names.length ? table instanceof Float32Array && table.length % 12 === 0 : table === undefined)) &&
    Array.isArray(take.frames) && take.frames.every(f => Array.isArray(f) && f.length === take.actors.length),
    'Invalid packed actor or frame layout.');
  need(take.fps === fps && take.frames.length === count && take.sampleRate === rate &&
    take.format === (cfg.handheld ? 'mira.web/2' : 'mira.web/1') && take.line === line &&
    take.voice instanceof Int16Array && take.voice.length === samples * 2, 'Unexpected performance.');
  const wav = audio(take.voice);
  need(hash(wav) === wavSha256, 'Packed voice checksum mismatch.');
  need(Array.isArray(captions) && (cfg.captions === undefined || (captions.length && captions.length <= 24 &&
    captions.every((c, i) => Number.isInteger(c?.start) && Number.isInteger(c.end) &&
      c.start >= (i ? captions[i - 1].end : 0) && c.end > c.start && c.end <= count * 1000 / fps &&
      typeof c.text === 'string' && c.text.trim()) &&
    captions.map(c => c.text).join(' ').replace(/ +/g, ' ') === line.replace(/ +/g, ' '))), 'Invalid captions.');
  const source = { configSha256: hash(metadata), takeSha256, wavSha256, fingerprint, line,
    performer: cfg.performer, portraitId: cfg.portraitId, format: take.format, fps, count, rate, samples, captions,
    rawSha256: hash(raw), transportSha256: hash(packed), ...(cfg.shared && { shared: cfg.shared }) };
  return { packed, wav, source };
}

export function captionAt(captions, index) {
  return captions.find(c => c.start * fps <= index * 1000 && index * 1000 < c.end * fps)?.text ?? '';
}

// The packed stream carries the same camera, rig and materials as live.mjs.
// Bypass its playback clock. Read the backbuffer in the same task as the draw.
async function createReader({ width, height, antialias }) {
  const { createGraphics } = await import('./graphics.mjs');
  const { panelTools } = await import('./panels.mjs');
  const { createStageRenderer } = await import('./stage-gl.mjs');
  const { deserialize, openTake } = await import('./stream.mjs');
  const raw = new Response(window.packed).body.pipeThrough(new DecompressionStream('gzip'));
  delete window.packed;
  const take = deserialize(await new Response(raw).arrayBuffer());
  const graphics = createGraphics(undefined, undefined, undefined, undefined, undefined, panelTools);
  const pose = openTake(graphics, take);
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const stage = createStageRenderer(canvas, graphics, { antialias });
  if (!stage) throw Error('WebGL2 is unavailable.');
  const { gl } = stage;
  const attrs = gl.getContextAttributes();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const adapter = gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
  const samples = gl.getParameter(gl.SAMPLES);
  if (attrs.alpha || gl.drawingBufferColorSpace !== 'srgb' || gl.drawingBufferWidth !== width ||
      gl.drawingBufferHeight !== height || attrs.antialias !== antialias || (antialias ? samples < 2 : samples !== 0)) {
    throw Error('Requested opaque sRGB buffer or antialiasing unavailable.');
  }
  const pixels = new Uint8Array(width * height * 4);
  window.paint = index => {
    const start = performance.now();
    stage.render(pose(index, 1));
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const ms = performance.now() - start;
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR || gl.getParameter(gl.FRAMEBUFFER_BINDING)) {
      throw Error('Failed WebGL2 portrait readback at frame ' + index);
    }
    const { calls, triangles, visibleInstances, jointBytes } = stage.stats();
    if (!calls || !triangles || !visibleInstances) throw Error('No visible presenter geometry.');
    return { calls, triangles, visibleInstances, jointBytes, ms };
  };
  window.chunk = ([offset, bytes]) => {
    const part = pixels.subarray(offset, offset + bytes);
    if (part.toBase64) return part.toBase64();
    let s = '';
    for (let i = 0; i < part.length; i += 16384) s += String.fromCharCode(...part.subarray(i, i + 16384));
    return btoa(s);
  };
  window.dispose = () => stage.dispose();
  return { adapter, samples, alpha: attrs.alpha, colorSpace: gl.drawingBufferColorSpace, antialias, width, height };
}

// Only the installed modules can execute. The intercepted origin has no server.
export async function withFrames(browser, site, { width: w = width, antialias = true, signal } = {}, consume) {
  need(Number.isInteger(w) && w >= 90 && w <= 1080 && w % 18 === 0 && typeof antialias === 'boolean',
    'Expected an even 9:16 image between 90 and 1080 pixels wide.');
  const h = w * 16 / 9;
  signal?.throwIfAborted();
  const { packed, source, wav } = readPack(site);
  const modules = new Map(['graphics', 'panels', 'panel-fit', 'morph-stream', 'stage-gl', 'stream'].map(name => {
    const file = name + '.mjs';
    return [origin + file, readFileSync(new URL((name === 'stream' ? './' : '../../../src/') + file, import.meta.url))];
  }));
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block', viewport: { width: 144, height: 128 } });
  const stop = () => context.close().catch(() => {});
  signal?.addEventListener('abort', stop, { once: true });
  try {
    signal?.throwIfAborted();
    await context.route('**/*', route => {
      const url = route.request().url();
      if (url === origin) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Frame</title>' });
      if (modules.has(url)) return route.fulfill({ contentType: 'text/javascript', body: modules.get(url) });
      return route.abort();
    });
    const page = await context.newPage();
    await page.goto(origin);
    await page.evaluate(n => { window.packed = new Uint8Array(n); }, packed.length);
    for (let at = 0; at < packed.length; at += block) {
      await page.evaluate(([at, text]) => {
        const data = Uint8Array.fromBase64 ? Uint8Array.fromBase64(text) : Uint8Array.from(atob(text), c => c.charCodeAt(0));
        window.packed.set(data, at);
      }, [at, packed.toString('base64', at, at + block)]);
    }
    const info = await page.evaluate(createReader, { width: w, height: h, antialias });
    const renderer = { ...info, browser: browser.version(), modules: Object.fromEntries(
      [...modules].map(([url, bytes]) => [url.slice(origin.length), hash(bytes)])) };
    const pixels = Buffer.alloc(w * h * 4);
    const stride = w * 4;
    const batch = Math.floor(block / stride) * stride;
    let busy = false;
    async function frame(index) {
      signal?.throwIfAborted();
      need(Number.isInteger(index) && index >= 0 && index < count, 'Expected a frame from 0 through 119.');
      need(!busy, 'Read one frame at a time.');
      busy = true;
      try {
        const stats = await page.evaluate(i => window.paint(i), index);
        for (let at = 0; at < pixels.length; at += batch) {
          const data = Buffer.from(await page.evaluate(args => window.chunk(args), [at, batch]), 'base64');
          need(data.length === Math.min(batch, pixels.length - at), 'Truncated frame.');
          for (let y = 0; y < data.length; y += stride) {
            data.copy(pixels, pixels.length - at - y - stride, y, y + stride);
          }
        }
        for (let i = 3; i < pixels.length; i += 4) if (pixels[i] !== 255) throw Error('Unexpected alpha.');
        const bytes = png({ width: w, height: h, pixels });
        return { index, sample: index * rate / fps, caption: captionAt(source.captions, index),
          ...stats, rgbaSha256: hash(pixels), sha256: hash(bytes), png: bytes };
      } finally { busy = false; }
    }
    const result = await consume({ source, wav, renderer, frame });
    await page.evaluate(() => window.dispose());
    return result;
  } finally {
    signal?.removeEventListener('abort', stop);
    await context.close();
  }
}
