// Keep the existing stream format and typed-array views. Only the joined
// screening site splits an already compiled take into two gzip members.
import { deserialize } from '../stream.mjs';

export const schema = 'mira.shared/1';

// A phoneme can add a lip or tongue joint on just one line. The GPU layout
// ends in four joint indices (one packed word for compact paint) and four
// weights. Copy words, never reinterpret the packed indices as JS floats.
function binding(actor, input) {
  const { id, data } = actor;
  if (!['face', 'oral'].includes(id) || !data.skinned || data.rigid) return [actor, null];
  const { stride, vertices } = data, width = data.paint ? 5 : 8;
  if (!(vertices instanceof Float32Array) || !Number.isInteger(stride) ||
      stride !== (data.paint ? 6 : 15) + (data.textured ? 2 : 0) + (data.tangentData ? 4 : 0) +
        (data.channelData ? 8 : 0) + width || !vertices.length || vertices.length % stride) {
    throw Error('Invalid portrait vertex layout.');
  }
  const count = vertices.length / stride * width;
  if (input !== undefined && (!(input instanceof Uint32Array) || input.length !== count)) {
    throw Error('Invalid portrait skin bindings.');
  }
  const copy = vertices.slice(), words = new Uint32Array(copy.buffer);
  const weights = input ?? new Uint32Array(count);
  for (let i = stride - width, j = 0; i < words.length; i += stride, j += width) {
    if (input) words.set(input.subarray(j, j + width), i);
    else {
      weights.set(words.subarray(i, i + width), j);
      words.fill(0, i, i + width);
    }
  }
  return [{ ...actor, data: { ...data, vertices: copy } }, weights];
}

export function separate(take) {
  const { actors, images, ...animation } = take;
  const rows = actors.map(actor => binding(actor));
  return {
    identity: { actors: rows.map(row => row[0]), images },
    motion: { animation, bindings: rows.map(row => row[1]) },
  };
}

export function assemble(identity, { animation, bindings }) {
  if (!Array.isArray(bindings) || bindings.length !== identity.actors.length) throw Error('Incomplete portrait bindings.');
  const actors = identity.actors.map((actor, i) => {
    const [model, row] = binding(actor, bindings[i]);
    if (row !== bindings[i]) throw Error('Unexpected portrait binding.');
    return model;
  });
  const { format, ...rest } = animation;
  return { format, actors, images: identity.images, ...rest };
}

async function read(path, digest) {
  const response = await fetch(path + '?v=' + digest, { redirect: 'error', cache: 'force-cache' });
  if (!response.ok) throw Error('Missing live portrait data.');
  const raw = await response.arrayBuffer();
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
  if (Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('') !== digest) {
    throw Error('Live portrait checksum mismatch.');
  }
  const source = new Response(raw).body.pipeThrough(new DecompressionStream('gzip'));
  return deserialize(await new Response(source).arrayBuffer());
}

export async function loadShared(config) {
  if (!globalThis.crypto?.subtle) throw Error('Use HTTPS or localhost for portrait verification.');
  const { shared, takeSha256 } = config;
  if (shared?.schema !== schema || !['./identity.bin', '../identity.bin'].includes(shared.src) ||
      ![shared.sha256, shared.sourceSha256, takeSha256].every(x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x))) {
    throw Error('Invalid shared portrait manifest.');
  }
  const [identity, motion] = await Promise.all([
    read(shared.src, shared.sha256), read('./take.bin', takeSha256),
  ]);
  if (motion.identitySha256 !== shared.sha256 || motion.sourceSha256 !== shared.sourceSha256 ||
      motion.animation?.line !== config.line || identity.portraitId !== config.portraitId) {
    throw Error('Mismatched portrait and performance.');
  }
  return assemble(identity, motion);
}
