// OKLab, D65 sRGB, L on a 0–1 scale. Matrices from Björn Ottosson,
// https://bottosson.github.io/posts/oklab/ (2021 revision).
const linear = Float64Array.from({ length: 256 }, (_, byte) => {
  const v = byte / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});

function oklab(rgba, offset) {
  const r = linear[rgba[offset]], g = linear[rgba[offset + 1]], b = linear[rgba[offset + 2]];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

// A descriptive bin using the scale of the CSS Color 4 gamut mapping
// procedure (https://www.w3.org/TR/css-color-4/). These pixel differences
// cannot establish whether a viewer recognizes a part at a given size.
const nearEqualThreshold = 0.02;
const round = x => Math.round(x * 1e6) / 1e6;

// Nearest-rank tails and the midpoint of the two central observations.
function summary(values) {
  const n = values.length;
  if (!n) return null;
  values.sort((a, b) => a - b);
  return { p10: round(values[Math.ceil(n / 10) - 1]),
    median: round((values[(n - 1) >> 1] + values[n >> 1]) / 2),
    p90: round(values[Math.ceil(9 * n / 10) - 1]) };
}

// The row-major mask marks visible target pixels with 1. Each in-frame
// side shared with a 0 counts once, including edges against occluders.
// Antialiasing, shading and resolution all affect these local differences.
export function partContrast(rgba, width, height, mask) {
  if (![width, height].every(n => Number.isInteger(n) && n >= 1 && n <= 320)) {
    throw new RangeError('Tile width and height must each be 1–320 pixels.');
  }
  const size = width * height;
  if (!(rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray) || rgba.length !== 4 * size) {
    throw new TypeError('Expected four sRGB RGBA bytes per pixel.');
  }
  if (!(mask instanceof Uint8Array) || mask.length !== size) {
    throw new TypeError('Expected a Uint8Array mask with one byte per pixel.');
  }

  const deltaE = [], deltaL = [], deltaC = [], deltaAB = [];
  let pixels = 0, touchesBorder = false, excludedPairs = 0, nearEqualPairs = 0;
  function edge(i, j) {
    if (mask[i] === mask[j]) return;
    // A translucent endpoint has no defined displayed color without a backdrop.
    if (rgba[4 * i + 3] !== 255 || rgba[4 * j + 3] !== 255) {
      excludedPairs++;
      return;
    }
    const [l, a, b] = oklab(rgba, 4 * i), [otherL, otherA, otherB] = oklab(rgba, 4 * j);
    const distance = Math.hypot(l - otherL, a - otherA, b - otherB);
    if (distance < nearEqualThreshold) nearEqualPairs++;
    deltaE.push(distance);
    deltaL.push(Math.abs(l - otherL));
    // Chroma magnitude can stay constant through a change in hue. Keep
    // the full distance in the chromatic plane as a separate measurement.
    deltaC.push(Math.abs(Math.hypot(a, b) - Math.hypot(otherA, otherB)));
    deltaAB.push(Math.hypot(a - otherA, b - otherB));
  }

  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      if (mask[i] > 1) throw new RangeError('Visible mask values must be 0 or 1.');
      if (mask[i]) {
        pixels++;
        if (!x || !y || x === width - 1 || y === height - 1) touchesBorder = true;
      }
      if (x + 1 < width) edge(i, i + 1);
      if (y + 1 < height) edge(i, i + width);
    }
  }
  const pairs = deltaE.length;
  return { pixels, touchesBorder, pairs, excludedPairs,
    deltaE: summary(deltaE), deltaL: summary(deltaL), deltaC: summary(deltaC), deltaAB: summary(deltaAB),
    nearEqualThreshold, nearEqualPairs, nearEqualFraction: pairs ? round(nearEqualPairs / pairs) : null };
}
