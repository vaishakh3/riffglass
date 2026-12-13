// Shaping and outline tessellation happen once when a target is planned.
// The player receives the resulting solids, including counters and side walls.
import earcut, { deviation } from 'earcut';
import * as hb from 'harfbuzzjs';
import { readFileSync } from 'node:fs';
import { Diagnostic } from './diagnostic.mjs';
import { fontUrls, unionOutlines } from './typography.mjs';

const faces = new Map();
function open({ key, bytes }) {
  let font = faces.get(key);
  if (!font) {
    const blob = new hb.Blob(Uint8Array.from(bytes ?? readFileSync(key)).buffer);
    font = new hb.Font(new hb.Face(blob));
    if (faces.size === 16) faces.delete(faces.keys().next().value);
    faces.set(key, font);
  }
  return font;
}
function shape(text, fonts, fail) {
  for (const source of [...fonts, ...fontUrls.map(key => ({ key }))]) {
    const font = open(source);
    const run = new hb.Buffer();
    run.addText(text);
    run.guessSegmentProperties();
    hb.shape(font, run);
    const glyphs = run.getGlyphInfos();
    if (glyphs.some(glyph => !glyph.codepoint)) continue;
    return { font, glyphs, positions: run.getGlyphPositions() };
  }
  fail('No single font covers this lettering. Use separate textMesh() calls for different scripts or supply a project font.');
}

function contours(commands, steps, fail, line = false) {
  const rings = [];
  let ring, total = 0;
  function finish() {
    if (!ring?.length) return;
    // Remove closing repeats and straight-line knots before triangulating.
    const turn = ([x, y], [a, b], [u, v]) => (a - x) * (v - b) - (b - y) * (u - a);
    ring = ring.filter((p, i) => p[0] !== ring.at(i - 1)[0] || p[1] !== ring.at(i - 1)[1]);
    ring = ring.filter((p, i) => Math.abs(turn(ring.at(i - 1), p, ring[(i + 1) % ring.length])) > 1e-9);
    const area = ring.reduce((s, [x, y], i) => s + ring.at(i - 1)[0] * y - ring.at(i - 1)[1] * x, 0);
    if (ring.length >= 3 && area) rings.push({ ring, area: Math.abs(area), holes: [] });
    ring = undefined;
  }
  for (const { type, values: v } of commands) {
    if (!line && (total += type === 'C' || type === 'Q' ? steps : 1) > 2048) fail('A glyph outline exceeds 2048 points. Reduce steps or choose a simpler font.');
    if (type === 'M') { finish(); ring = [v]; }
    else if (type === 'Z') finish();
    else if (type === 'L') ring.push(v);
    else if (type === 'Q' || type === 'C') {
      const start = ring.at(-1);
      for (let i = 1; i <= steps; i++) {
        const t = i / steps, s = 1 - t;
        ring.push([0, 1].map(j => type === 'Q'
          ? start[j] * s * s + 2 * v[j] * t * s + v[j + 2] * t * t
          : start[j] * s ** 3 + 3 * v[j] * t * s * s + 3 * v[j + 2] * t * t * s + v[j + 4] * t ** 3));
      }
    } else fail('Unsupported font outline. Use a static font with quadratic or cubic curves.');
  }
  finish();
  return rings.sort((a, b) => b.area - a.area);
}

function contains(ring, [x, y]) {
  let inside = false;
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = ring[i], [c, d] = ring.at(i - 1);
    if ((b > y) !== (d > y) && x < a + (y - b) * (c - a) / (d - b)) inside = !inside;
  }
  return inside;
}

function caps(rings, fail) {
  // Winding conventions differ between TrueType and CFF. Classify
  // counters by containment, retaining islands inside counters.
  const groups = [];
  for (let i = 0; i < rings.length; i++) {
    const current = rings[i];
    let parent;
    for (let j = i - 1; j >= 0; j--) {
      if (contains(rings[j].ring, current.ring[0])) { parent = rings[j]; break; }
    }
    if (parent && !parent.counter) {
      current.counter = true;
      parent.holes.push(current.ring);
    } else groups.push(current);
  }
  return groups.map(({ ring, holes }) => {
    const triangles = [];
    const values = ring.flat(), indices = [];
    for (const hole of holes) {
      indices.push(values.length / 2);
      values.push(...hole.flat());
    }
    const order = earcut(values, indices);
    if (!order.length || !(deviation(values, indices, 2, order) < 1e-6)) fail('A glyph has crossing outlines. Choose another font or adjust steps.');
    const point = i => [values[2 * i], values[2 * i + 1]];
    for (let i = 0; i < order.length; i += 3) triangles.push([point(order[i]), point(order[i + 1]), point(order[i + 2])]);
    return triangles;
  });
}

function extrude(triangles, transform, depth, fail) {
  const polygons = [];
  const edges = new Map();
  for (const triangle of triangles) {
    const front = triangle.map(([x, y]) => [...transform(x, y), depth / 2]);
    const back = front.map(([x, y]) => [x, y, -depth / 2]);
    polygons.push(front, back.toReversed());
    // Use the actual boundary of the cap. Earcut can omit collinear
    // vertices and the side walls must meet the very same edges.
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3;
      const key = front[i] + '/' + front[j];
      if (edges.delete(front[j] + '/' + front[i])) continue;
      if (edges.has(key)) fail('A glyph contains overlapping edges. Try another font.');
      edges.set(key, [back[i], back[j], front[j], front[i]]);
    }
  }
  polygons.push(...edges.values());
  if (polygons.length > 4096) fail('One glyph exceeds 4096 faces. Reduce steps or choose a simpler font.');
  return { polygons };
}

export function lettering(text, height, depth, tracking, steps, fonts, loc) {
  const fail = message => { throw new Diagnostic('RG438', message, loc); };
  const { font, glyphs, positions } = shape(text, fonts, fail);
  const cache = new Map(), parts = [];
  let pen = 0, gap = 0, amount = 0;
  let low = Infinity, high = -Infinity;
  for (const [i, glyph] of glyphs.entries()) {
    const { xOffset, xAdvance, yOffset } = positions[i];
    if (i && glyph.cluster !== glyphs[i - 1].cluster) gap += tracking;
    if (!cache.has(glyph.codepoint)) cache.set(glyph.codepoint, contours(font.glyphToJson(glyph.codepoint), steps, fail));
    for (const { ring } of cache.get(glyph.codepoint)) {
      amount += ring.length;
      if (amount > 16384) fail('Lettering exceeds 16384 outline points. Shorten the text or reduce steps.');
      for (const [, y] of ring) {
        low = Math.min(low, y + yOffset);
        high = Math.max(high, y + yOffset);
      }
      parts.push({ x: pen + xOffset, y: yOffset, gap, ring });
    }
    pen += xAdvance;
  }
  if (!(high > low)) fail('textMesh() needs lettering with visible outlines.');
  // Use font-sized coordinates for the path operation, even when the
  // finished model is only a few millimeters tall.
  const scale = height / (high - low);
  const combined = unionOutlines(parts.map(part => part.ring.map(([x, y]) => [
    x + part.x + part.gap / scale, y + part.y,
  ])));
  if (!combined) fail('Could not join these outlines. Try a simpler font or a shorter line.');
  const groups = caps(contours(combined, steps, fail, true), fail);
  if (!groups.length) fail('textMesh() needs lettering with visible outlines.');
  if (groups.length > 256) fail('Lettering exceeds 256 disconnected shapes. Use a shorter line.');
  let left = Infinity, right = -Infinity;
  for (const triangles of groups) for (const face of triangles) for (const [x] of face) {
    left = Math.min(left, x);
    right = Math.max(right, x);
  }
  if (!((right - left) * scale <= 1000)) fail('Lettering must fit within 1000m. Reduce the height or tracking.');
  return groups.map(triangles => extrude(triangles, (x, y) => [
    (x - (left + right) / 2) * scale, (y - (low + high) / 2) * scale,
  ], depth, fail));
}
