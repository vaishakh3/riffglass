import { createHash } from 'node:crypto';
import { Diagnostic } from './diagnostic.mjs';

export const textureBudget = 8 * 1024 * 1024;
const maxDimension = 512;
const dimension = value => Number.isSafeInteger(value) && value > 0 && value <= maxDimension;

function textureId(width, height, pixels) {
  return createHash('sha256').update(`${width}x${height}\n`).update(pixels).digest('hex');
}

function opaque(pixels) {
  for (let at = 3; at < pixels.length; at += 4) if (pixels[at] !== 255) return false;
  return true;
}

export function textureAsset(media, location) {
  if (media.kind !== 'image' || !dimension(media.width) || !dimension(media.height)) {
    throw new Diagnostic('RG435', 'A texture needs an imported still image up to 512 × 512 pixels.', location);
  }
  const { width, height, pixels } = media.picture(0);
  if (!opaque(pixels)) throw new Diagnostic('RG435', 'The base-color texture profile requires opaque pixels.', location);
  return { id: textureId(width, height, pixels), width, height, rgba: pixels.toString('base64') };
}

// A texture from decoded RGBA pixels; transparency is discarded.
export function textureFromPixels(width, height, pixels) {
  const solid = Buffer.from(pixels);
  for (let at = 3; at < solid.length; at += 4) solid[at] = 255;
  return { id: textureId(width, height, solid), width, height, rgba: solid.toString('base64') };
}

export function validateTextureAssets(list, invalid) {
  const assets = new Set();
  if (list === undefined) return assets;
  if (!Array.isArray(list) || !list.length || list.length > 256) invalid('invalid texture table.');
  let total = 0;
  for (const texture of list) {
    if (!texture || typeof texture.id !== 'string' || !/^[a-f0-9]{64}$/.test(texture.id) || assets.has(texture.id) ||
        !dimension(texture.width) || !dimension(texture.height)) invalid('invalid texture dimensions or identity.');
    const { id, width, height, rgba } = texture;
    const size = width * height * 4;
    total += size;
    if (total > textureBudget || typeof rgba !== 'string' || rgba.length !== Math.ceil(size / 3) * 4) invalid('invalid texture payload size.');
    const bytes = Buffer.from(rgba, 'base64');
    if (bytes.length !== size || bytes.toString('base64') !== rgba || !opaque(bytes) || textureId(width, height, bytes) !== id) {
      invalid('texture bytes do not match their opaque RGBA identity.');
    }
    assets.add(id);
  }
  return assets;
}
