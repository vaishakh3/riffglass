import { createHash } from 'node:crypto';
import { maxTextureDimension, textureBudget } from './image-input.mjs';
import { Diagnostic } from './diagnostic.mjs';

export { textureBudget };
const dimension = value => Number.isSafeInteger(value) && value > 0 && value <= maxTextureDimension;

function textureId(width, height, pixels) {
  return createHash('sha256').update(`${width}x${height}\n`).update(pixels).digest('hex');
}

function opaque(pixels) {
  for (let at = 3; at < pixels.length; at += 4) if (pixels[at] !== 255) return false;
  return true;
}

export function textureAsset(media, location) {
  if (media.kind !== 'image' || !dimension(media.width) || !dimension(media.height)) {
    throw new Diagnostic('RG435', 'A texture needs an imported still image up to 1024 × 1024 pixels.', location);
  }
  const { width, height, pixels } = media.picture(0);
  if (!opaque(pixels)) throw new Diagnostic('RG435', 'The base-color texture profile requires opaque pixels.', location);
  return { id: textureId(width, height, pixels), width, height, rgba: pixels.toString('base64') };
}

// A sky file is a Radiance picture (.hdr): light, not display values, so a sun in it can be far brighter than white.
// Each pixel is kept as the file holds it, three 8-bit amounts and a shared power of two (RGBE).
const skyAcross = 1024;
const skyDown = 512;
export function skyAsset(bytes, location) {
  const bad = message => { throw new Diagnostic('RG435', message, location); };
  let at = 0;
  const line = () => {
    const end = bytes.indexOf(10, at);
    if (end < 0 || end - at > 512) bad('A sky file needs a Radiance .hdr picture.');
    const text = bytes.toString('latin1', at, end).replace(/\r$/, '');
    at = end + 1;
    return text;
  };
  if (!/^#\?(RADIANCE|RGBE)$/.test(line())) bad('A sky file needs a Radiance .hdr picture.');
  let format;
  for (let count = 0; ; count++) {
    const text = line();
    if (!text) break;
    if (count === 64) bad('A sky file needs a Radiance .hdr picture.');
    if (text.startsWith('FORMAT=')) format = text.slice(7);
  }
  if (format !== '32-bit_rle_rgbe') bad('A sky file needs the 32-bit_rle_rgbe format.');
  const size = /^-Y (\d{1,5}) \+X (\d{1,5})$/.exec(line());
  if (!size) bad('A sky file needs its rows from the top and its columns from the left (-Y height +X width).');
  const [height, width] = [Number(size[1]), Number(size[2])];
  if (width < 4 || height < 4 || width > skyAcross || height > skyDown) bad(`A sky file needs 4 to ${skyAcross} pixels across and 4 to ${skyDown} down.`);
  const pixels = Buffer.alloc(width * height * 4);
  for (let row = 0; row < height; row++) {
    const packed = width >= 8 && width < 32768 && bytes[at] === 2 && bytes[at + 1] === 2 && (bytes[at + 2] << 8 | bytes[at + 3]) === width;
    if (!packed) {
      if (at + width * 4 > bytes.length) bad('The sky file ends before its last row.');
      bytes.copy(pixels, row * width * 4, at, at + width * 4);
      at += width * 4;
      continue;
    }
    at += 4;
    for (let channel = 0; channel < 4; channel++) {
      for (let column = 0; column < width;) {
        const count = bytes[at++];
        if (count === undefined) bad('The sky file ends before its last row.');
        const run = count > 128 ? count - 128 : count;
        if (!run || column + run > width || at + (count > 128 ? 1 : run) > bytes.length) bad('The sky file has a damaged row.');
        for (let step = 0; step < run; step++) pixels[(row * width + column++) * 4 + channel] = count > 128 ? bytes[at] : bytes[at + step];
        at += count > 128 ? 1 : run;
      }
    }
  }
  return { id: textureId(width, height, pixels), width, height, rgbe: pixels.toString('base64') };
}

// A texture from decoded RGBA pixels; transparency is discarded.
// Light worked out by the compiler, already in the four bytes a sky file keeps for each pixel.
export function skyFromPixels(width, height, pixels) {
  const bytes = Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  return { id: textureId(width, height, bytes), width, height, rgbe: bytes.toString('base64') };
}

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
    const sky = texture?.rgbe !== undefined;
    if (!texture || typeof texture.id !== 'string' || !/^[a-f0-9]{64}$/.test(texture.id) || assets.has(texture.id) ||
        (sky ? texture.rgba !== undefined || !(Number.isSafeInteger(texture.width) && texture.width >= 4 && texture.width <= skyAcross && texture.height >= 4 && texture.height <= skyDown) : !dimension(texture.width)) ||
        !dimension(texture.height)) invalid('invalid texture dimensions or identity.');
    const { id, width, height } = texture;
    const rgba = sky ? texture.rgbe : texture.rgba;
    const size = width * height * 4;
    total += size;
    if (total > textureBudget || typeof rgba !== 'string' || rgba.length !== Math.ceil(size / 3) * 4) invalid('invalid texture payload size.');
    const bytes = Buffer.from(rgba, 'base64');
    if (bytes.length !== size || bytes.toString('base64') !== rgba || !sky && !opaque(bytes) || textureId(width, height, bytes) !== id) {
      invalid('texture bytes do not match their opaque RGBA identity.');
    }
    assets.add(id);
  }
  return assets;
}
