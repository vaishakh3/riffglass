// Photographic print curves after each scene's ACES transform. The numbers
// control contrast, midtone exposure, warmth of the highlights, saturation
// and shadow lift for the BT.709 delivery.
const looks = {
  approach: [0.19, 0.22, 0.50, 0.98, 1.08],
  pursuit: [0.39, 0.195, 1, 0.97, 0.73],
  contact: [0.31, 0.23, 0.86, 0.98, 1.35],
  bead: [0.20, 0.25, 0.65, 0.97, 1.32],
  inversion: [0.21, 0.195, 0.03, 0.96, 1.01],
  'storm-approach': [0.32, 0.35, -0.09, 0.96, 0.22],
  'storm-exit': [0.24, 0.53, -0.08, 1.04, 0.60],
};

// Build each curve just once. Weight the split tone by luma so the door
// numbers stay neutral in deep shade and the red ink holds its density.
function curve([contrast, exposure, warmth, saturation, lift]) {
  const channels = Array.from({ length: 3 }, () => new Float32Array(256));
  for (let i = 0; i < 256; i++) {
    const y = i / 255;
    const w = y * (1 - y);
    // The transfer from sRGB to BT.709 compresses the first few codes.
    // Add most of the fill in the lower midtones and taper to zero at white.
    const fill = lift * (10 + 92 * y) * (1 - y) ** 3;
    const value = 3 + fill + 249 * (y + w * ((2 * y - 0.83) * contrast + exposure));
    const amber = w * y * warmth;
    channels[0][i] = value + 101 * amber;
    channels[1][i] = value + 24 * amber;
    channels[2][i] = value - 89 * amber + 7 * w;
  }
  return [...channels, saturation];
}
const curves = new Map(Object.entries(looks).map(([key, settings]) => [key, curve(settings)]));
export function develop(pixels, width, height, shot) {
  const [red, green, blue, chroma] = curves.get(shot);
  const out = new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  // Mild optical falloff at the corners. Keep the alpha channel intact.
  let k = 0;
  for (let y = 0; y < height; y++) {
    const row = ((2 * y + 1) / height - 1) ** 2 * 0.36;
    for (let x = 0; x < width; x++, k += 4) {
      const r = pixels[k], g = pixels[k + 1], b = pixels[k + 2];
      const l = (54 * r + 183 * g + 19 * b + 128) >> 8;
      const radius = row + ((2 * x + 1) / width - 1) ** 2 * 0.64;
      const gain = 1.01 - 0.24 * radius * radius;
      out[k]     = gain * (red[l]   + chroma * (r - l));
      out[k + 1] = gain * (green[l] + chroma * (g - l));
      out[k + 2] = gain * (blue[l]  + chroma * (b - l));
    }
  }
  return pixels;
}
