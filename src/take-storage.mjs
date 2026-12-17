// A removable envelope for stage captures. Game evaluation, replay hashes and
// film input always see the original .take file, including its final newline.
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import { Diagnostic } from './diagnostic.mjs';
import { maxAuthoredRecordingTicks } from './game-input.mjs';
import { audioRate } from './media-format.mjs';
import { atomic, fileInside, hash, maximumTake, readProjectFile, relativePath, validateTake } from './project.mjs';
import {
  compactStageFormat, indexedStageFormat, legacyStageAssets, legacyStageObjects,
  maximumAssetBytes, maximumAssetParts, maximumPoseChanges, maximumStageObjects, maximumStageRows,
} from './stage-take.mjs';
import { textureBudget } from './texture-assets.mjs';

const magic = Buffer.from('RGTA/1\n');
const headerLimit = 64 * 1024;
const storageLimit = maximumTake + 128 * 1024;
const fullStageFormat = 'riffglass.stage-take/1';
const formats = [fullStageFormat, compactStageFormat, indexedStageFormat];
// Match the decoded sound limits in game-audio.mjs, even for dual mono.
const soundLimit = 16 * 1024 * 1024;
const soundCount = 64, textureCount = 256;
const validDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const within = (n, max) => Number.isSafeInteger(n) && n > 0 && n <= max;
const exact = (object, keys) => object && typeof object === 'object' && Object.keys(object).length === keys.length &&
  keys.every(key => Object.hasOwn(object, key));
const fail = message => { throw new Diagnostic('RG305', message); };

function inputBytes(value, limit) {
  if (!(value instanceof Uint8Array) || !within(value.byteLength, limit)) fail(`Expected 1–${limit} input bytes.`);
  return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
}

function encode(value, newline) {
  try { return Buffer.from(JSON.stringify(value) + (newline ? '\n' : '')); }
  catch { fail('Invalid or excessively nested take data.'); }
}

function parse(bytes, newline = false) {
  let value;
  try { value = JSON.parse(bytes.toString('utf8')); }
  catch { fail('Invalid take archive JSON.'); }
  if (!encode(value, newline).equals(bytes)) fail('Use the original compact JSON written by Riffglass, with at most one final LF.');
  return value;
}

function validate(value) {
  if (!formats.includes(value?.format)) fail('Expected a Riffglass stage take in format /1, /2 or /3.');
  try { validateTake(value, 'stage capture'); }
  catch (error) {
    if (error instanceof Diagnostic) throw error;
    fail('Invalid stage take data.');
  }
}

// Leave transforms, repeated slots, event order and existing mesh codecs untouched.
// Only replace the three known base64 fields, in a fixed and verifiable order.
function mediaFields(take) {
  const fields = [];
  if (take.audio !== undefined) {
    const sounds = take.audio?.sounds;
    if (!Array.isArray(sounds) || !within(sounds.length, soundCount)) fail('Invalid archive sound table.');
    for (const entry of sounds) {
      if (!Array.isArray(entry) || entry.length !== 2 || !within(entry[1]?.samples, 16 * audioRate)) fail('Invalid archive sound length.');
      fields.push({ object: entry[1], key: 'pcm', bytes: entry[1].samples * 4 });
    }
  }
  if (take.textures !== undefined) {
    if (!Array.isArray(take.textures) || !within(take.textures.length, textureCount)) fail('Invalid archive texture table.');
    for (const texture of take.textures) {
      const sky = texture?.rgbe !== undefined;
      if (!within(texture?.width, 1024) || !within(texture.height, sky ? 512 : 1024) ||
          (sky && (texture.rgba !== undefined || texture.width < 4 || texture.height < 4))) fail('Invalid archive texture dimensions.');
      fields.push({ object: texture, key: sky ? 'rgbe' : 'rgba', bytes: texture.width * texture.height * 4 });
    }
  }
  return fields;
}

// One little-endian 16-bit delta per distinct channel. Wrap, never clip.
function pcmDeltas(pcm) {
  let channels = 1;
  for (let i = 0; i < pcm.length; i += 4) {
    if (pcm.readUInt16LE(i) !== pcm.readUInt16LE(i + 2)) { channels = 2; break; }
  }
  const data = Buffer.allocUnsafe(pcm.length / 2 * channels);
  for (let i = 0, at = 0; i < pcm.length; i += 4) {
    for (let c = 0; c < channels * 2; c += 2) {
      const delta = pcm.readUInt16LE(i + c) - (i ? pcm.readUInt16LE(i + c - 4) : 0);
      data.writeUInt16LE(delta & 0xffff, at);
      at += 2;
    }
  }
  return { codec: channels === 1 ? 'pcm1' : 'pcm2', data };
}

function restorePCM(data, mono) {
  const pcm = mono ? Buffer.allocUnsafe(data.length * 2) : data;
  const stride = mono ? 2 : 4;
  for (let i = 0, at = 0; i < pcm.length; i += 4, at += stride) {
    for (let c = 0; c < stride; c += 2) {
      const sample = data.readUInt16LE(at + c) + (i ? pcm.readUInt16LE(i + c - 4) : 0);
      pcm.writeUInt16LE(sample & 0xffff, i + c);
    }
    if (mono) pcm.writeUInt16LE(pcm.readUInt16LE(i), i + 2);
  }
  return pcm;
}

function compress(raw, kind) {
  const { data, codec } = kind === 'pcm' ? pcmDeltas(raw) : { data: raw, codec: kind };
  const payload = brotliCompressSync(data, { params: {
    [constants.BROTLI_PARAM_QUALITY]: 4, [constants.BROTLI_PARAM_LGWIN]: 22,
  } });
  return { payload, descriptor: { codec, stored: payload.length, bytes: raw.length, digest: hash(raw) } };
}

export function packTakeStorage(input) {
  const bytes = inputBytes(input, maximumTake);
  const newline = bytes.at(-1) === 10;
  const take = parse(bytes, newline);
  validate(take);
  const media = mediaFields(take).map(({ object, key }) => {
    const raw = Buffer.from(object[key], 'base64');
    object[key] = '';
    return compress(raw, key);
  });
  const body = compress(encode(take, newline), 'json');
  const header = encode({
    source: { format: take.format, bytes: bytes.length, digest: hash(bytes) },
    body: body.descriptor, media: media.map(block => block.descriptor),
  });
  const size = Buffer.alloc(4);
  size.writeUInt32LE(header.length);
  const archive = Buffer.concat([magic, size, header, body.payload, ...media.map(block => block.payload)]);
  if (header.length > headerLimit || archive.length > storageLimit) fail('Take archive exceeds the storage limit.');
  return archive;
}

function readHeader(bytes) {
  const prefix = magic.length + 4;
  if (bytes.length < prefix || !bytes.subarray(0, magic.length).equals(magic)) fail('Expected RGTA/1. Use a compatible Riffglass take storage reader.');
  const length = bytes.readUInt32LE(magic.length);
  if (!within(length, headerLimit) || prefix + length >= bytes.length) fail('Invalid take archive header length.');
  const header = parse(bytes.subarray(prefix, prefix + length));
  if (!exact(header, ['source', 'body', 'media'])) fail('Invalid take archive header.');
  const { source, body, media } = header;
  if (!exact(source, ['format', 'bytes', 'digest']) || !formats.includes(source.format) ||
      !within(source.bytes, maximumTake) || !validDigest(source.digest)) fail('Invalid source take description or unsupported stage version.');
  if (!Array.isArray(media) || media.length > soundCount + textureCount || body?.codec !== 'json') fail('Invalid archive block table.');
  let offset = prefix + length, total = 0, sounds = 0, textures = 0, pcm = 0, pixels = 0;
  // Account for every input byte and each padded base64 field before opening
  // any stream. An archive cannot buy more memory by splitting a large sound.
  for (const block of [body, ...media]) {
    if (!exact(block, ['codec', 'stored', 'bytes', 'digest']) || !within(block.stored, bytes.length - offset) ||
        !within(block.bytes, maximumTake) || !validDigest(block.digest)) fail('Invalid archive block size or digest.');
    offset += block.stored;
    if (block === body) { total = block.bytes; continue; }
    if (block.bytes % 4) fail('Invalid archive media alignment.');
    if (block.codec === 'pcm1' || block.codec === 'pcm2') {
      if (++sounds > soundCount || block.bytes > 16 * audioRate * 4 || (pcm += block.bytes) > soundLimit) fail('Archive exceeds the PCM budget.');
    } else if (block.codec === 'rgba' || block.codec === 'rgbe') {
      if (++textures > textureCount || block.bytes > 1024 * (block.codec === 'rgbe' ? 512 : 1024) * 4 ||
          (pixels += block.bytes) > textureBudget) fail('Archive exceeds the texture budget.');
    } else fail('Unsupported archive media codec.');
    total += Math.ceil(block.bytes / 3) * 4;
  }
  if (offset !== bytes.length || total !== source.bytes) fail('Archive lengths do not match the source or storage size.');
  return { source, body, media, offset: prefix + length };
}

function readBlock(bytes, offset, block) {
  const mono = block.codec === 'pcm1';
  const expected = mono ? block.bytes / 2 : block.bytes;
  let result;
  try {
    result = brotliDecompressSync(bytes.subarray(offset, offset + block.stored), { maxOutputLength: expected, info: true });
  } catch { fail('Cannot decompress take block within the declared size.'); }
  if (result.engine.bytesWritten !== block.stored || result.buffer.length !== expected) fail('Take block length mismatch.');
  const data = mono || block.codec === 'pcm2' ? restorePCM(result.buffer, mono) : result.buffer;
  if (hash(data) !== block.digest) fail('Take block digest mismatch.');
  return data;
}

function checkModel(take, format) {
  if (take?.format !== format || !within(take.endTick, maxAuthoredRecordingTicks) ||
      !Array.isArray(take.samples) || take.samples.length !== take.endTick + 1) fail('Invalid archived stage track.');
  const limit = format === indexedStageFormat ? maximumStageObjects : legacyStageObjects;
  let changes = 0, rows = 0;
  for (const frame of take.samples) {
    if (!Array.isArray(frame) || frame.length < 3 || frame.length > 4 ||
        !Array.isArray(frame[2]) || frame[2].length > limit) fail('Invalid archived stage frame.');
    if ((rows += frame[2].length) > maximumStageRows) fail('Too many expanded stage rows in archive.');
    for (const pose of frame[2]) {
      if (format !== fullStageFormat && (pose === null || typeof pose === 'number')) continue;
      if (++changes > maximumPoseChanges) fail('Too many archived stage poses.');
    }
  }
  if (format !== fullStageFormat) {
    if (!within(take.scene?.bytes, maximumAssetBytes)) fail('Invalid archived stage asset size.');
    return;
  }
  const assets = take.scene?.assets;
  if (!Array.isArray(assets) || assets.length > legacyStageAssets) fail('Invalid archived stage assets.');
  let parts = 0;
  for (const mesh of assets) {
    if (!Array.isArray(mesh) || (parts += mesh.length) > maximumAssetParts) fail('Archive exceeds the stage part budget.');
  }
}

export function unpackTakeStorage(input) {
  const bytes = inputBytes(input, storageLimit);
  const { source, body, media, offset: start } = readHeader(bytes);
  let offset = start;
  const skeleton = readBlock(bytes, offset, body);
  offset += body.stored;
  const newline = skeleton.at(-1) === 10;
  const take = parse(skeleton, newline);
  checkModel(take, source.format);
  const fields = mediaFields(take);
  if (media.length !== fields.length) fail('Archive media count mismatch.');
  fields.forEach(({ object, key, bytes }, i) => {
    const { codec, bytes: size } = media[i];
    if (object[key] !== '' || size !== bytes || (key === 'pcm' ? !['pcm1', 'pcm2'].includes(codec) : codec !== key)) {
      fail('Archive media descriptor does not match the take.');
    }
  });
  fields.forEach(({ object, key }, i) => {
    object[key] = readBlock(bytes, offset, media[i]).toString('base64');
    offset += media[i].stored;
  });
  const output = encode(take, newline);
  if (output.length !== source.bytes || hash(output) !== source.digest) fail('Restored take digest mismatch.');
  validate(take);
  return output;
}

// A captured project's source is optional. Use the normal project-relative
// path rules and publish with an exclusive link, even on a concurrent write.
export function storeTakeFile(root, input, output, pack) {
  const from = pack ? '.take' : '.rgta', to = pack ? '.rgta' : '.take';
  if (!output) throw new Diagnostic('RG000', `Choose a new destination with --out <file${to}>.`);
  if (!relativePath(input) || !input.endsWith(from) || !relativePath(output) || !output.endsWith(to) ||
      /^(takes|packages)\/objects\//i.test(output)) {
    throw new Diagnostic('RG401', `Choose a project-relative ${from} input and a new ${to} output outside the object stores.`);
  }
  const source = readProjectFile(root, input, pack ? maximumTake : storageLimit);
  const bytes = pack ? packTakeStorage(source) : unpackTakeStorage(source);
  const file = fileInside(root, output, { write: true });
  try { atomic(file, bytes, undefined, { exclusive: true }); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Diagnostic('RG401', `Output ${output} already exists. Choose a new path.`);
    throw error;
  }
  return { input, output, inputBytes: source.length, bytes: bytes.length, inputSha256: hash(source), sha256: hash(bytes) };
}
