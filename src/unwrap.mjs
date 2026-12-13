// Lays every flat region of a mesh into one unit square without overlap, at one scale for the whole mesh.
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unwrapMargin = 1 / 256;

function plane(points) {
  const normal = [0, 0, 0];
  for (let index = 0; index < points.length; index++) {
    const [a, b] = [points[index], points[(index + 1) % points.length]];
    normal[0] += (a[1] - b[1]) * (a[2] + b[2]);
    normal[1] += (a[2] - b[2]) * (a[0] + b[0]);
    normal[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  const length = Math.hypot(...normal);
  if (!(length > 1e-12)) return undefined;
  const unit = normal.map(value => value / length);
  return { normal: unit, w: dot(unit, points[0]) };
}

// Shelves filled left to right; returns each chart's corner, or nothing when the square is too small.
function shelves(charts, scale) {
  const places = [];
  let x = 0;
  let y = 0;
  let row = 0;
  for (const { width, height } of charts) {
    const w = width * scale + 2 * unwrapMargin;
    const h = height * scale + 2 * unwrapMargin;
    if (w > 1) return undefined;
    if (x + w > 1) { x = 0; y += row; row = 0; }
    if (y + h > 1) return undefined;
    places.push([x + unwrapMargin, y + unwrapMargin]);
    x += w;
    row = Math.max(row, h);
  }
  return places;
}

// `parts` is a list of polygon lists. Returns UVs in the same shape, or nothing when the regions cannot fit.
export function unwrap(parts) {
  const charts = [];
  const owners = parts.map((polygons, part) => {
    const local = [];
    return polygons.map(points => {
      const support = plane(points);
      if (!support) return undefined;
      let chart = local.find(({ normal, w }) => dot(normal, support.normal) > 1 - 1e-9 && Math.abs(w - support.w) < 1e-6);
      if (!chart) {
        const { normal } = support;
        const axis = Math.abs(normal[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
        const right = cross(axis, normal);
        const length = Math.hypot(...right);
        const u = right.map(value => value / length);
        // V runs down the image, so the picture reads unmirrored from outside the surface.
        chart = { ...support, u, v: cross(u, normal), low: [Infinity, Infinity], high: [-Infinity, -Infinity], order: charts.length, part };
        local.push(chart);
        charts.push(chart);
      }
      for (const point of points) [chart.u, chart.v].forEach((direction, side) => {
        const value = dot(point, direction);
        chart.low[side] = Math.min(chart.low[side], value);
        chart.high[side] = Math.max(chart.high[side], value);
      });
      return chart;
    });
  });
  if (!charts.length) return undefined;
  // sin/cos can differ in their last bit across JS engines. Ranking by
  // those bits can swap entire UV charts and lose a baked image at play
  // time. Compare dimensions in nanometers, with source order as the tie
  // breaker. Retain the original lengths for packing and projection.
  const rank = length => Math.round(length * 1e9);
  for (const chart of charts) {
    const [width, height] = [chart.high[0] - chart.low[0], chart.high[1] - chart.low[1]];
    chart.turned = rank(height) > rank(width);
    [chart.width, chart.height] = chart.turned ? [height, width] : [width, height];
  }
  const sorted = charts.toSorted((a, b) => rank(b.height) - rank(a.height) || rank(b.width) - rank(a.width) || a.order - b.order);
  let low = 0;
  let places = shelves(sorted, 0);
  if (!places) return undefined;
  let high = (1 - 2 * unwrapMargin) / Math.max(...charts.map(chart => chart.width));
  for (let step = 0; step < 40; step++) {
    const middle = (low + high) / 2;
    const fit = shelves(sorted, middle);
    if (fit) { low = middle; places = fit; } else high = middle;
  }
  sorted.forEach((chart, index) => { chart.place = places[index]; });
  const round = value => Math.round(Math.min(Math.max(value, 0), 1) * 1e6) / 1e6;
  return {
    scale: low,
    charts: charts.length,
    uvs: parts.map((polygons, part) => polygons.map((points, index) => {
      const chart = owners[part][index];
      if (!chart) return points.map(() => [0, 0]);
      return points.map(point => {
        const a = (dot(point, chart.u) - chart.low[0]) * low;
        const b = (dot(point, chart.v) - chart.low[1]) * low;
        // A turned chart is rotated a quarter turn, not mirrored.
        const [x, y] = chart.turned ? [b, chart.height * low - a] : [a, b];
        return [round(chart.place[0] + x), round(chart.place[1] + y)];
      });
    })),
  };
}
