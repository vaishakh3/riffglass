// External renderers supply a finished sRGB image. Validate a PNG before
// checkpointing it, so an interrupted encode cannot pin a corrupt frame.
import { checkedFramePng } from './png-input.mjs';
import { png } from './artifacts.mjs';
import { Diagnostic } from './diagnostic.mjs';

export function frameInput(picture, { index, width, height }) {
  const fail = () => {
    throw new Diagnostic('RG405', `Frame ${index} needs ${width}×${height} RGBA pixels or a valid non-interlaced 8-bit RGB or RGBA PNG.`);
  };
  const pixels = picture?.pixels;
  if (pixels instanceof Uint8Array || pixels instanceof Uint8ClampedArray) {
    if (picture.width !== width || picture.height !== height || pixels.length !== width * height * 4) fail();
    return png({ width, height, pixels });
  }
  return checkedFramePng(picture, width, height) || fail();
}

export function frameOrder(first, last, order) {
  const count = last - first;
  if (order === undefined) return Array.from({ length: count }, (_, i) => i + first);
  if (!Array.isArray(order) || order.length !== count || order.some(i => !Number.isInteger(i) || i < first || i >= last) ||
      new Set(order).size !== count || order.includes(undefined)) {
    throw new Diagnostic('RG405', `List each frame index from ${first} to ${last - 1} exactly once.`);
  }
  return order.slice();
}
