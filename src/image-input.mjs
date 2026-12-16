import { Diagnostic } from './diagnostic.mjs';

// Inspect dimensions before starting either decoder. The media paths also
// check the decoded stream, including each frame of an image sequence.
export const stillPixels = 16 * 1024 * 1024;
export const sourceLimit = 64 * 1024 * 1024;
export const maxTextureDimension = 1024;

export const textureBudget = 8 * 1024 * 1024;
export const largeTextureProfile = '32MiB';
export const textureAllowance = profile => profile === largeTextureProfile ? 32 * 1024 * 1024 : textureBudget;

// The project or playground owns the profile. Only large embedded maps
// activate combined accounting. Standalone inputs and field bakes never
// get the extra bytes. Browser paths retain their legacy checks until then.
export function targetTextures(profile, { browser = false } = {}) {
  let direct = 0, embedded = 0, count = 0, named = 0, large = false;
  const allowance = textureAllowance(profile);
  function remaining() {
    if (!large) return browser ? undefined : textureBudget - direct;
    return Math.min(textureBudget - direct, allowance - direct - embedded);
  }
  function charge(width, height, location, fromGlb = false) {
    const bytes = width * height * 4;
    if (fromGlb) {
      embedded += bytes;
      large ||= width > 512 || height > 512;
    } else {
      direct += bytes;
      named++;
    }
    count++;
    if (!large && browser) return;
    const inputs = large ? count : named;
    if (inputs > 256) throw new Diagnostic('RG435', 'A target supports up to 256 texture inputs.', location);
    if (remaining() >= 0) return;
    if (direct > textureBudget) {
      throw new Diagnostic('RG435', 'Standalone and generated textures exceed 8 MiB of decoded texture pixels.', location);
    }
    const notes = allowance === textureBudget && direct + embedded <= textureAllowance(largeTextureProfile)
      ? ['For trusted GLBs, set "textureProfile": "32MiB" in riffglass.json or select 32 MiB in the playground.'] : [];
    throw new Diagnostic('RG435', 'A target supports up to ' + allowance / (1024 * 1024) + ' MiB of decoded texture pixels.', location, notes);
  }
  // Field snapshots share the input count only for targets using large GLB maps.
  return { charge, remaining, textureSlots: () => large ? 256 - count : undefined };
}

// An opt-in on one GLB image never selects a new decoder or grants memory.
export function glbImageSide(image) {
  const request = image?.extras?.riffglassTexture;
  return request?.version === 1 && request.maxSide === maxTextureDimension ? maxTextureDimension : 512;
}

// Keep the original per-axis ceiling for GLBs using the legacy fit.
export const sourcePixels = legacy => legacy ? 16384 * 16384 : stillPixels;

function bounded(codec, width, height, legacy) {
  if (width > 0 && height > 0 && width <= 16384 && height <= 16384 && width * height <= sourcePixels(legacy)) {
    return { codec, width, height };
  }
}

export function stillHeader(bytes, legacy = false) {
  if (!(bytes instanceof Uint8Array) || bytes.length > sourceLimit) return;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 33 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a &&
      view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452) {
    return bounded('png', view.getUint32(16), view.getUint32(20), legacy);
  }
  if (bytes.length < 4 || view.getUint16(0) !== 0xffd8) return;
  for (let at = 2; at < bytes.length;) {
    if (bytes[at++] !== 0xff) return;
    while (bytes[at] === 0xff) at++;
    const marker = bytes[at++];
    if (!marker || marker === 0xda || marker === 0xd9 || at + 2 > bytes.length) return;
    const size = view.getUint16(at);
    if (size < 2 || at + size > bytes.length) return;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (size < 11 || size !== 8 + 3 * bytes[at + 7]) return;
      return bounded('mjpeg', view.getUint16(at + 5), view.getUint16(at + 3), legacy);
    }
    at += size;
  }
}
