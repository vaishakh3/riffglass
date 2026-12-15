import CanvasKitInit from 'canvaskit-wasm';
import unicodeBidi from 'bidi-js';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Diagnostic } from './diagnostic.mjs';

const kit = await CanvasKitInit();
const bidi = unicodeBidi();
export const fontUrls = ['NotoSans-Regular', 'NotoSansArabic-Regular', 'NotoSansDevanagari-Regular']
  .map(name => new URL(`./fonts/${name}.ttf`, import.meta.url));
export const typographyFiles = [...fontUrls, ...['canvaskit-wasm', 'canvaskit-wasm/bin/canvaskit.wasm', 'bidi-js']
  .map(specifier => new URL(import.meta.resolve(specifier)))];

const defaults = {
  fonts: [], align: 'center', direction: 'auto', safeArea: 0.05,
  captionColor: '#fff3d8', captionBackground: '#151018', locale: 'und',
};
const providers = new Map();
const measurements = new Map();
const images = new Map();
const imageBudget = 24 * 1024 * 1024;
export const fontLimit = 4 * 1024 * 1024;
export const fontPath = /^fonts\/objects\/([a-f0-9]{64})\.(ttf|otf)$/;
let imageBytes = 0;
let bundled;

export function validateTypeface(bytes, location) {
  // Use one sfnt face. Collections would also need a pinned face index.
  if (bytes.length < 12 || ![0x00010000, 0x4f54544f].includes(bytes.readUInt32BE(0))) {
    throw new Diagnostic('RG438', 'Use a single TrueType or OpenType font file.', location);
  }
  const face = kit.Typeface.MakeFreeTypeFaceFromData(Uint8Array.from(bytes).buffer);
  if (!face) throw new Diagnostic('RG438', 'The font could not be opened as a TrueType or OpenType face.', location);
  try {
    return { name: face.getFamilyName(), extension: bytes.readUInt32BE(0) === 0x4f54544f ? 'otf' : 'ttf' };
  } finally { face.delete(); }
}

// Resolve overlaps in a shaped line before extruding its boundary.
// Union preserves nonzero fill across accents and joining scripts.
export function unionOutlines(rings) {
  const data = [];
  for (const points of rings) {
    for (const [index, [x, y]] of points.entries()) data.push(index ? kit.LINE_VERB : kit.MOVE_VERB, x, y);
    data.push(kit.CLOSE_VERB);
  }
  const path = kit.Path.MakeFromCmds(data);
  if (!path) return;
  let clean;
  try {
    clean = kit.Path.MakeFromOp(path, path, kit.PathOp.Union);
    if (!clean) return;
    const result = [], commands = clean.toCmds();
    for (let i = 0; i < commands.length;) {
      const verb = commands[i++];
      if (verb === kit.CLOSE_VERB) result.push({ type: 'Z' });
      else if (verb === kit.MOVE_VERB || verb === kit.LINE_VERB) {
        result.push({ type: verb === kit.MOVE_VERB ? 'M' : 'L', values: [commands[i++], commands[i++]] });
      } else return;
    }
    return result;
  } finally {
    clean?.delete();
    path.delete();
  }
}

function fontStack(fonts) {
  bundled ??= fontUrls.map((url, index) => ({ key: `noto-${index}`, bytes: readFileSync(url) }));
  const faces = new Map([...fonts, ...bundled].map(face => [face.key, face.bytes]));
  const families = [...faces.keys()];
  const key = families.join('/');
  let provider = providers.get(key);
  if (!provider) {
    provider = kit.TypefaceFontProvider.Make();
    for (const [name, bytes] of faces) provider.registerFont(bytes, name);
  }
  providers.delete(key);
  providers.set(key, provider);
  if (providers.size > 4) {
    const oldest = providers.keys().next().value;
    providers.get(oldest).delete();
    providers.delete(oldest);
  }
  return { provider, families };
}

function paragraph(stack, text, direction, size, color, locale, width = 1_100_000, align = kit.TextAlign.Left) {
  const style = new kit.ParagraphStyle({
    textDirection: direction === 'rtl' ? kit.TextDirection.RTL : kit.TextDirection.LTR,
    textAlign: align,
    maxLines: text.split('\n').length,
    disableHinting: true,
    textStyle: { fontFamilies: stack.families, fontSize: size, color: kit.parseColorString(color), locale },
  });
  const builder = kit.ParagraphBuilder.MakeFromFontProvider(style, stack.provider);
  try {
    builder.addText(text);
    const line = builder.build();
    line.layout(width);
    return line;
  } finally { builder.delete(); }
}

function metrics(stack, text, direction, size, color, padding, locale) {
  const line = paragraph(stack, text, direction, size, color, locale);
  try {
    return { width: Math.ceil(line.getLongestLine()) + padding * 2, height: Math.ceil(line.getHeight()) + padding * 2,
      unsupported: line.unresolvedCodepoints().slice(0, 8).map(code => String.fromCodePoint(code)) };
  } finally { line.delete(); }
}

function drawRow(stack, text, style, row) {
  const surface = kit.MakeSurface(row.tileWidth, row.tileHeight);
  if (!surface) throw new Diagnostic('RG438', 'Could not allocate a text tile.');
  try {
    const line = text.includes('\n') ?
      paragraph(stack, text, row.direction, row.size, row.color, style.locale, row.width - 2 * row.padding, row.align) :
      paragraph(stack, text, row.direction, row.size, row.color, style.locale);
    try {
      const canvas = surface.getCanvas();
      if (row.role === 'caption') canvas.clear(kit.parseColorString(style.captionBackground));
      canvas.drawParagraph(line, row.padding, row.padding);
      const pixels = canvas.readPixels(0, 0, {
        width: row.tileWidth, height: row.tileHeight, colorType: kit.ColorType.RGBA_8888,
        alphaType: kit.AlphaType.Unpremul, colorSpace: kit.ColorSpace.SRGB,
      });
      if (!pixels) throw new Diagnostic('RG438', 'Could not read the rendered text tile.');
      return { width: row.tileWidth, height: row.tileHeight, pixels };
    } finally { line.delete(); }
  } finally { surface.dispose(); }
}

export function filmText(text, role, width, height, style = defaults, color, labelSize, paint = false) {
  if (!text.isWellFormed() || text.length > 4096 || text.split('\n').length > 4 ||
      /[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]/.test(text)) {
    throw new Diagnostic('RG438', 'Shaped film text supports up to four lines totaling 4096 UTF-16 code units.');
  }
  if (!text) return { width: 0, height: 0, unsupported: [], overflow: false };
  text = text.normalize('NFC');
  const key = JSON.stringify([text, role, width, height, style.fonts.map(face => face.key), style.align, style.direction,
    style.safeArea, style.captionColor, style.captionBackground, style.locale, color, labelSize]);
  let row = measurements.get(key);
  if (!row) {
    const direction = style.direction === 'auto' ? (bidi.getEmbeddingLevels(text).paragraphs[0].level & 1 ? 'rtl' : 'ltr') :
      style.direction;
    const x = Math.round(width * style.safeArea);
    const y = Math.round(height * style.safeArea);
    const availableWidth = width - 2 * x;
    const bandTop = role === 'title' ? Math.max(y, Math.round(height * 0.35)) :
      role === 'subtitle' ? Math.max(y, Math.round(height * 0.54)) : y;
    const bandEnd = role === 'title' ? Math.min(height - y, Math.round(height * 0.54)) :
      role === 'subtitle' ? Math.min(height - y, Math.round(height * 0.71)) : height - y;
    const availableHeight = Math.max(0, bandEnd - bandTop);
    const minimum = role === 'label' ? Math.min(8, labelSize) : 8;
    const suggested = { title: height * 0.105, subtitle: height * 0.045, caption: height * 0.047, label: labelSize }[role];
    let size = Math.max(minimum, Math.min(240, Math.round(suggested)));
    const paddingAt = size => Math.max(1, Math.ceil(size * (role === 'caption' ? 0.22 : 0.09)));
    let padding = paddingAt(size);
    const stack = fontStack(style.fonts);
    color = role === 'caption' ? style.captionColor : color;
    let span = metrics(stack, text, direction, size, color, padding, style.locale);
    while (size > minimum && (span.width > availableWidth || span.height > availableHeight)) {
      const ratio = Math.min(availableWidth / span.width, availableHeight / span.height);
      size = Math.max(minimum, Math.min(size - 1, Math.floor(size * ratio)));
      padding = paddingAt(size);
      span = metrics(stack, text, direction, size, color, padding, style.locale);
    }
    const tileWidth = Math.min(availableWidth, span.width);
    const tileHeight = Math.min(availableHeight, span.height);
    const alignRight = (style.align === 'start' && direction === 'rtl') || (style.align === 'end' && direction === 'ltr');
    const align = style.align === 'center' ? kit.TextAlign.Center : alignRight ? kit.TextAlign.Right : kit.TextAlign.Left;
    const inset = style.align === 'center' ? Math.round((availableWidth - tileWidth) / 2) : alignRight ? availableWidth - tileWidth : 0;
    const top = role === 'caption' ? bandEnd - tileHeight : bandTop + Math.round((availableHeight - tileHeight) / 2);
    row = { ...span, direction, size, padding, color, role, align, tileWidth, tileHeight, x: x + inset, y: top, availableWidth, availableHeight,
      overflow: span.width > availableWidth || span.height > availableHeight };
  }
  measurements.delete(key);
  measurements.set(key, row);
  if (measurements.size > 128) measurements.delete(measurements.keys().next().value);
  if (!paint) return row;
  if (row.unsupported.length) {
    throw new Diagnostic('RG438', `No font covers ${row.unsupported.map(glyph => `U+${glyph.codePointAt(0).toString(16).toUpperCase()}`).join(', ')} in the ${role}.`);
  }
  if (row.overflow) throw new Diagnostic('RG438', `The shaped ${role} does not fit in its ${row.availableWidth}x${row.availableHeight} safe area.`, undefined, [],
    { kind: 'text-overflow', parameter: role });
  let tile = images.get(key);
  if (tile) {
    images.delete(key);
  } else {
    tile = drawRow(fontStack(style.fonts), text, style, row);
    imageBytes += tile.pixels.byteLength;
  }
  images.set(key, tile);
  while (imageBytes > imageBudget || images.size > 128) {
    const oldest = images.keys().next().value;
    imageBytes -= images.get(oldest).pixels.byteLength;
    images.delete(oldest);
  }
  return { ...row, tile };
}
