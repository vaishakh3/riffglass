import { createHash } from 'node:crypto';
import { brotliCompressSync, brotliDecompressSync, constants, deflateSync, inflateSync } from 'node:zlib';
import { Diagnostic } from './diagnostic.mjs';
import { maxAuthoredRecordingTicks } from './game-input.mjs';

export const maximumPoseChanges = 85_000;
export const compactStageFormat = 'riffglass.stage-take/2';
export const indexedStageFormat = 'riffglass.stage-take/3';
export const legacyStageAssets = 256;
export const legacyStageObjects = 256;
export const maximumStageObjects = 4096;
// A wide frame spends the same total slot budget as several legacy ticks.
export const maximumStageRows = (maxAuthoredRecordingTicks + 1) * legacyStageObjects;
export const maximumAssetParts = 8192;
export const maximumAssetBytes = 96 * 1024 * 1024;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

// Every pose is an array of seven scalars followed by optional shape weights,
// animation clocks, blend controls and/or local turns. Treat them as one unit.
export function samePose(previous, pose) {
  if (previous?.length !== pose.length) return false;
  for (let i = 0; i < 7; i++) if (previous[i] !== pose[i]) return false;
  return pose.length === 7 || JSON.stringify(previous) === JSON.stringify(pose);
}

// Compression is confined to the storage boundary. The recorder, trajectory
// hashes, editor and film sampler all see complete rows in draw order.
// Only the preceding frame is addressable. When the active window of a
// level advances, a stationary object may change draw slots without changing
// any part of its pose. A slot number copies the row, never an asset.
function packFrames(frames, indexed) {
  let changes = 0, slotsUsed = 0;
  const samples = frames.map(([view, background, objects, ...light], tick) => {
    slotsUsed = countStageRows(slotsUsed, objects.length);
    const previous = frames[tick - 1]?.[2] ?? [];
    let slots;
    const rows = objects.map((pose, slot) => {
      if (previous[slot] === pose || samePose(previous[slot], pose)) return null;
      if (indexed) {
        slots ??= new Map(previous.map(([id], i) => [id, i]));
        const from = slots.get(pose[0]);
        if (from !== undefined && samePose(previous[from], pose)) return from;
      }
      changes++;
      return pose;
    });
    return [view, background, rows, ...light];
  });
  return { changes, samples };
}

export function needsIndexedStage(take) {
  return take.scene.assets.length > legacyStageAssets || take.samples.some(frame => frame[2].length > legacyStageObjects);
}

// A fixed pitch or roll is stored as a single local quaternion.
export function rigidStagePose(row) {
  return row.length === 7 || row.length === 9 && row[7] === null && Array.isArray(row[8]?.tilt) && Object.keys(row[8]).length === 1;
}

export function countStageRows(total, slots) {
  if (slots > maximumStageObjects || total + slots > maximumStageRows) {
    throw new Diagnostic('RG405', 'A stage take allows 4,096 objects per frame and 524,544 rows in total.');
  }
  return total + slots;
}

export function packStageTake(take, { indexed = false } = {}) {
  indexed ||= needsIndexedStage(take);
  let packed = packFrames(take.samples, indexed);
  if (!indexed && packed.changes > maximumPoseChanges) {
    indexed = true;
    packed = packFrames(take.samples, true);
  }
  if (packed.changes > maximumPoseChanges) throw new Diagnostic('RG405', 'The take exceeds 85,000 changed object poses.');
  const raw = Buffer.from(JSON.stringify(take.scene.assets));
  if (raw.length > maximumAssetBytes) throw new Diagnostic('RG405', 'The take exceeds 96 MiB of uncompressed stage assets.');
  // Long windows capture repeated geometry (e.g. overlapping track sections)
  // well beyond the 32 KiB reach of DEFLATE. Keep every number lossless.
  const bytes = indexed ? brotliCompressSync(raw, { params: {
    [constants.BROTLI_PARAM_QUALITY]: 4, [constants.BROTLI_PARAM_LGWIN]: 22,
  } }) : deflateSync(raw, { level: 6 });
  const scene = {
    codec: indexed ? 'br-json' : 'deflate-json', bytes: raw.length, digest: digest(raw),
    data: bytes.toString('base64'),
  };
  return { ...take, format: indexed ? indexedStageFormat : compactStageFormat, scene, samples: packed.samples };
}

function decodeAssets(scene, indexed, invalid) {
  if (!scene || Object.keys(scene).sort().join() !== 'bytes,codec,data,digest' || scene.codec !== (indexed ? 'br-json' : 'deflate-json') ||
      !Number.isSafeInteger(scene.bytes) || scene.bytes < 2 || scene.bytes > maximumAssetBytes ||
      typeof scene.digest !== 'string' || !/^[a-f0-9]{64}$/.test(scene.digest) || typeof scene.data !== 'string') {
    invalid('invalid compressed stage assets.');
  }
  const payload = Buffer.from(scene.data, 'base64');
  if (payload.toString('base64') !== scene.data) invalid('invalid compressed stage data.');
  let decoded;
  try {
    decoded = (indexed ? brotliDecompressSync : inflateSync)(payload, { maxOutputLength: scene.bytes, info: true });
  } catch { invalid('cannot decompress stage assets within the declared size.'); }
  if (decoded.engine.bytesWritten !== payload.length || decoded.buffer.length !== scene.bytes ||
      digest(decoded.buffer) !== scene.digest) invalid('stage asset size or digest mismatch.');
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decoded.buffer));
  } catch { invalid('invalid stage asset JSON.'); }
}

export function unpackStageTake(take, invalid) {
  if (!Array.isArray(take.samples) || take.samples.length !== take.endTick + 1 ||
      take.samples.length > maxAuthoredRecordingTicks + 1) invalid('invalid compact stage track length.');
  const indexed = take.format === indexedStageFormat;
  const limit = indexed ? maximumStageObjects : legacyStageObjects;
  let previous = [], count = 0, rows = 0;
  const samples = take.samples.map(frame => {
    if (!Array.isArray(frame) || frame.length < 3 || frame.length > 4 ||
        !Array.isArray(frame[2]) || frame[2].length > limit) invalid('invalid compact stage frame.');
    if ((rows += frame[2].length) > maximumStageRows) invalid('too many expanded stage rows.');
    const objects = frame[2].map((pose, slot) => {
      if (pose === null || indexed && typeof pose === 'number') {
        const from = pose ?? slot;
        if (!Number.isInteger(from) || from < 0 || from >= previous.length) invalid('missing previous stage pose.');
        return previous[from];
      }
      if (!Array.isArray(pose)) invalid('invalid compact stage pose.');
      if (++count > maximumPoseChanges) invalid('too many changed object poses.');
      return pose;
    });
    previous = objects;
    return [frame[0], frame[1], objects, ...frame.slice(3)];
  });
  return { ...take, format: 'riffglass.stage-take/1', samples, scene: { assets: decodeAssets(take.scene, indexed, invalid) } };
}
