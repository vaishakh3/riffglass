import { createHash } from 'node:crypto';
import { deflateSync, inflateSync } from 'node:zlib';
import { Diagnostic } from './diagnostic.mjs';
import { maxAuthoredRecordingTicks } from './game-input.mjs';

export const maximumPoseChanges = 85_000;
export const compactStageFormat = 'riffglass.stage-take/2';
const maximumAssetBytes = 96 * 1024 * 1024;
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
export function packStageTake(take) {
  const raw = Buffer.from(JSON.stringify(take.scene.assets));
  if (raw.length > maximumAssetBytes) throw new Diagnostic('RG405', 'The take exceeds 96 MiB of uncompressed stage assets.');
  const scene = {
    codec: 'deflate-json', bytes: raw.length, digest: digest(raw),
    data: deflateSync(raw, { level: 6 }).toString('base64'),
  };
  const samples = take.samples.map(([view, background, objects, ...light], tick) => {
    const previous = take.samples[tick - 1]?.[2];
    const rows = objects.map((pose, slot) => previous?.[slot] === pose || samePose(previous?.[slot], pose) ? null : pose);
    return [view, background, rows, ...light];
  });
  return { ...take, format: compactStageFormat, scene, samples };
}

function decodeAssets(scene, invalid) {
  if (!scene || Object.keys(scene).sort().join() !== 'bytes,codec,data,digest' || scene.codec !== 'deflate-json' ||
      !Number.isSafeInteger(scene.bytes) || scene.bytes < 2 || scene.bytes > maximumAssetBytes ||
      typeof scene.digest !== 'string' || !/^[a-f0-9]{64}$/.test(scene.digest) || typeof scene.data !== 'string') {
    invalid('invalid compressed stage assets.');
  }
  const payload = Buffer.from(scene.data, 'base64');
  if (payload.toString('base64') !== scene.data) invalid('invalid compressed stage data.');
  let decoded;
  try {
    decoded = inflateSync(payload, { maxOutputLength: scene.bytes, info: true });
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
  let previous = [], count = 0;
  const samples = take.samples.map(frame => {
    if (!Array.isArray(frame) || frame.length < 3 || frame.length > 4 ||
        !Array.isArray(frame[2]) || frame[2].length > 256) invalid('invalid compact stage frame.');
    const objects = frame[2].map((pose, slot) => {
      if (pose !== null) {
        if (++count > maximumPoseChanges) invalid('too many changed object poses.');
        return pose;
      }
      if (!previous[slot]) invalid('missing previous stage pose.');
      return previous[slot];
    });
    previous = objects;
    return [frame[0], frame[1], objects, ...frame.slice(3)];
  });
  return { ...take, format: 'riffglass.stage-take/1', samples, scene: { assets: decodeAssets(take.scene, invalid) } };
}
