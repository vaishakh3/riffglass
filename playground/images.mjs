import { glbImageSide, maxTextureDimension, sourceLimit, stillHeader, stillPixels, textureAllowance, textureBudget } from '../src/image-input.mjs';

// The playground additionally accepts WebP as a standalone texture.
function webp(bytes) {
  if (bytes.length < 25) return;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57454250) return;
  let width, height;
  const type = view.getUint32(12);
  if (type === 0x5650384c && bytes[20] === 0x2f) { // VP8L
    const size = view.getUint32(21, true);
    width = (size & 16383) + 1;
    height = ((size >>> 14) & 16383) + 1;
  } else if (bytes.length >= 30 && type === 0x56503858) { // VP8X
    width = (view.getUint32(23, true) >>> 8) + 1;
    height = (view.getUint32(26, true) >>> 8) + 1;
  } else if (bytes.length >= 30 && type === 0x56503820) { // VP8
    width = view.getUint16(26, true) & 16383;
    height = view.getUint16(28, true) & 16383;
  }
  return width && height && width <= 16384 && height <= 16384 && width * height <= stillPixels;
}

async function pixels(blob, side) {
  const image = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, side / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale)), height = Math.max(1, Math.round(image.height * scale));
    const pen = new OffscreenCanvas(width, height).getContext('2d');
    pen.fillStyle = '#000';
    pen.fillRect(0, 0, width, height);
    pen.drawImage(image, 0, 0, width, height);
    return { width, height, pixels: new Uint8Array(pen.getImageData(0, 0, width, height).data.buffer) };
  } finally {
    image.close();
  }
}

export async function pixelsOf(file) {
  if (file.size > sourceLimit) throw new Error('Image exceeds the source limit.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!stillHeader(bytes) && !webp(bytes)) throw new Error('Unsupported image dimensions or format.');
  return pixels(file, 512);
}

// A sky stores light. Its last channel is the exponent even for an opaque scene.
export function bakedImage(id, width, source, skyHeight) {
  const pixels = Uint8Array.from(source);
  if (!skyHeight) for (let at = 3; at < pixels.length; at += 4) pixels[at] = 255;
  let bytes = '';
  for (let at = 0; at < pixels.length; at += 0x8000) bytes += String.fromCharCode(...pixels.subarray(at, at + 0x8000));
  return { id, width, height: skyHeight ?? width, [skyHeight ? 'rgbe' : 'rgba']: btoa(bytes) };
}

export function pictureKey(start, length, side) {
  return side === maxTextureDimension ? `${start}:${length}:${side}` : `${start}:${length}`;
}

// Cache each embedded image by its byte range and requested fit. The worker uses the
// same ranges when importing the model. Unsupported images keep their factors.
export async function picturesIn(glb, textureProfile, files = [], replacing) {
  const pictures = new Map(), inputs = new Map();
  let projected = 0, large = false;
  try {
    const jsonLength = new DataView(glb).getUint32(12, true);
    const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonLength)));
    for (const image of doc.images ?? []) {
      if (inputs.size === 32) break;
      const view = doc.bufferViews?.[image?.bufferView];
      const offset = view?.byteOffset ?? 0, length = view?.byteLength;
      const start = 28 + jsonLength + offset, side = glbImageSide(image);
      const key = pictureKey(start, length, side);
      if (view?.buffer !== 0 || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) ||
          length <= 0 || start + length > glb.byteLength || inputs.has(key)) continue;
      const bytes = new Uint8Array(glb, start, length);
      const size = stillHeader(bytes, side === 512);
      if (!size) continue;
      const scale = Math.min(1, side / Math.max(size.width, size.height));
      const width = Math.max(1, Math.round(size.width * scale)), height = Math.max(1, Math.round(size.height * scale));
      projected += width * height * 4;
      large ||= width > 512 || height > 512;
      inputs.set(key, { bytes, side });
    }
  } catch { return pictures; }
  const limit = textureAllowance(textureProfile);
  function checkCache() {
    let total = projected, combined = large;
    if (inputs.size && limit > textureBudget) {
      // Include a large map already on the page even when the next file
      // only adds smaller maps. Never charge the file we are replacing.
      for (const [name, file] of files) if (name !== replacing && file.pictures) {
        for (const picture of file.pictures.values()) {
          total += picture.width * picture.height * 4;
          combined ||= picture.width > 512 || picture.height > 512;
        }
      }
    }
    if (combined && total > limit) throw new Error(limit === textureBudget
      ? 'The model exceeds 8 MiB of decoded texture pixels. For trusted GLBs, select 32 MiB before adding the file.'
      : 'The loaded models would exceed 32 MiB of decoded texture pixels.');
  }
  checkCache();
  for (const [key, { bytes, side }] of inputs) {
    try { pictures.set(key, await pixels(new Blob([bytes]), side)); } catch {}
  }
  // Another drop may have finished while the browser decoded this file.
  checkCache();
  return pictures;
}
