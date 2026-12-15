// Scalar oracle frozen from d7560d8. Kept out of the runtime.
export function nearest(depths, size, a, b, c, reach = 0, marks, mark) {
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(area) < 1e-10) return;
  const x0 = Math.max(0, Math.ceil(Math.min(a[0], b[0], c[0]) - 0.5));
  const x1 = Math.min(size - 1, Math.floor(Math.max(a[0], b[0], c[0]) - 0.5));
  const y0 = Math.max(0, Math.ceil(Math.min(a[1], b[1], c[1]) - 0.5));
  const y1 = Math.min(size - 1, Math.floor(Math.max(a[1], b[1], c[1]) - 0.5));
  // Each corner's weight changes by a fixed step from one cell to the next.
  const [stepA, stepB] = [-(c[1] - b[1]) / area, -(a[1] - c[1]) / area];
  const [a2, b2, c2] = [a[2], b[2], c[2]];
  for (let y = y0; y <= y1; y++) {
    const startA = ((c[0] - b[0]) * (y + 0.5 - b[1]) - (c[1] - b[1]) * (0.5 - b[0])) / area;
    const startB = ((a[0] - c[0]) * (y + 0.5 - c[1]) - (a[1] - c[1]) * (0.5 - c[0])) / area;
    const row = y * size;
    for (let x = x0; x <= x1; x++) {
      const wa = startA + stepA * x;
      const wb = startB + stepB * x;
      const wc = 1 - wa - wb;
      if (wa < -1e-9 || wb < -1e-9 || wc < -1e-9) continue;
      const along = wa * a2 + wb * b2 + wc * c2;
      const depth = reach ? Math.min(1, 1 / along / reach) : along;
      if (depth < depths[row + x]) {
        depths[row + x] = depth;
        if (marks) marks[row + x] = mark;
      }
    }
  }
}
