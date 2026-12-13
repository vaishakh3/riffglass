// Compare every pixel, including the silhouette. The upper tail counts a pixel once, by its worst channel.
export function pictureDifference(a, b) {
  if (!a.length || a.length % 4 || a.length !== b.length) throw new Error('Expected two equally sized RGBA images.');
  const histogram = new Uint32Array(256);
  let sum = 0, over = 0;
  for (let at = 0; at < a.length; at += 4) {
    let worst = 0;
    for (let c = 0; c < 3; c++) {
      const error = Math.abs(a[at + c] - b[at + c]);
      sum += error;
      worst = Math.max(worst, error);
    }
    histogram[worst]++;
    if (worst > 8) over++;
  }
  const count = a.length / 4;
  let below = 0;
  const p95 = histogram.findIndex(value => (below += value) >= count * 0.95);
  return { meanRGB: sum / (count * 3), p95MaxRGB: p95, shareOver8: over / count };
}
