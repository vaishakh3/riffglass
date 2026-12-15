// Resample the verified original's one quaternion channel through Three.js.
// This deliberately handles only the frozen exporter's two trailing views.
// Keeping the rest of the binary chunk avoids changing any scene data.
import assert from 'node:assert/strict';
import { QuaternionKeyframeTrack } from 'three';

export function bakeThree(bytes) {
  const end = 20 + bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.subarray(20, end)), binary = bytes.subarray(end + 8);
  const [clip] = doc.animations, [sampler] = clip.samplers;
  assert(clip.samplers.length === 1 && clip.channels.length === 1 && sampler.interpolation === 'LINEAR' &&
    clip.channels[0].target.path === 'rotation' && doc.nodes[clip.channels[0].target.node].name === 'product');
  const time = doc.accessors[sampler.input], rotation = doc.accessors[sampler.output];
  const a = doc.bufferViews[time.bufferView], b = doc.bufferViews[rotation.bufferView];
  assert(time.type === 'SCALAR' && rotation.type === 'VEC4');
  for (const accessor of [time, rotation]) {
    assert(accessor.count === 5 && accessor.componentType === 5126 && !accessor.byteOffset);
    accessor.count = 49;
  }
  assert(a.byteLength === 20 && b.byteLength === 80 && a.byteOffset + 20 === b.byteOffset &&
    b.byteOffset + 80 === binary.length && !a.byteStride && !b.byteStride);
  const values = view => Array.from({ length: view.byteLength / 4 }, (_, i) => binary.readFloatLE(view.byteOffset + 4 * i));
  const track = new QuaternionKeyframeTrack('product.quaternion', values(a), values(b));
  const interpolate = track.createInterpolant();
  a.byteLength = 49 * 4;
  b.byteOffset = a.byteOffset + a.byteLength;
  b.byteLength = 49 * 16;
  const data = Buffer.alloc(b.byteOffset + b.byteLength);
  binary.copy(data, 0, 0, a.byteOffset);
  for (let frame = 0; frame <= 48; frame++) {
    const t = frame / 24;
    data.writeFloatLE(t, a.byteOffset + frame * 4);
    interpolate.evaluate(t).forEach((v, i) => data.writeFloatLE(v, b.byteOffset + frame * 16 + i * 4));
  }
  doc.buffers[0].byteLength = data.length;
  const json = Buffer.from(JSON.stringify(doc));
  const padding = Buffer.alloc((4 - json.length % 4) % 4, 32);
  const header = Buffer.from(bytes.subarray(0, 20));
  const chunk = Buffer.from(bytes.subarray(end, end + 8));
  header.writeUInt32LE(28 + json.length + padding.length + data.length, 8);
  header.writeUInt32LE(json.length + padding.length, 12);
  chunk.writeUInt32LE(data.length);
  return Buffer.concat([header, json, padding, chunk, data]);
}
