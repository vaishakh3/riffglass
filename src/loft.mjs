// Shape-preserving cubic Hermite interpolation on nonuniform intervals.
// At a turning point use zero slope. Otherwise use the weighted harmonic
// mean of the neighboring secants. A loop has no one-sided endpoints.
export function profileCurve(sections, spans, channels, closed = false) {
  const next = i => sections[(i + 1) % sections.length];
  const slopes = channels.map(field => {
    const rates = spans.map((span, i) => (next(i)[field] - sections[i][field]) / span);
    return sections.map((_, i) => {
      if (!closed && !i) return rates[0];
      if (i === rates.length) return rates.at(-1);
      const prev = i ? i - 1 : rates.length - 1;
      const a = rates[prev], b = rates[i];
      if (a * b <= 0) return 0;
      const p = 2 * spans[i] + spans[prev], q = spans[i] + 2 * spans[prev];
      return (p + q) / (p / a + q / b);
    });
  });
  return (i, t) => {
    const first = sections[i], last = next(i);
    if (!t) return first;
    if (t === 1) return last;
    const u = 1 - t, section = {};
    channels.forEach((field, k) => {
      section[field] = first[field] * u * u * (1 + 2 * t) + last[field] * t * t * (1 + 2 * u) +
        spans[i] * t * u * (u * slopes[k][i] - t * slopes[k][(i + 1) % sections.length]);
    });
    return section;
  };
}

// Sections are parallel superellipses, in order from -Z to +Z.
export function loftGeometry(sections, sides, steps) {
  const spans = sections.slice(1).map((s, i) => s.z - sections[i].z);
  const profile = profileCurve(sections, spans, ['width', 'height', 'x', 'y', 'exponent']);
  const rings = [];
  for (const [i, span] of spans.entries()) {
    rings.push(sections[i]);
    for (let j = 1; j < steps; j++) {
      const section = profile(i, j / steps);
      section.z = sections[i].z + j / steps * span;
      rings.push(section);
    }
  }
  rings.push(sections.at(-1));

  // Put the texture seam on the underside. Share each ring vertex at both ends of the wrap.
  const clean = value => Math.abs(value) < 1e-14 ? 0 : value;
  const circle = Array.from({ length: sides }, (_, i) => {
    const angle = 2 * Math.PI * i / sides;
    return [clean(Math.sin(angle)), clean(-Math.cos(angle))];
  });
  const points = rings.map(({ x, y, z, width, height, exponent }) => circle.map(([a, b]) => {
    const radius = (Math.abs(a) ** exponent + Math.abs(b) ** exponent) ** (-1 / exponent);
    return [x + width * radius * a / 2, y + height * radius * b / 2, z];
  }));
  const polygons = [], uvs = [];
  const distance = rings.at(-1).z - rings[0].z;
  const v = index => (rings[index].z - rings[0].z) / distance;
  for (let i = 0; i < points.length - 1; i++) {
    const near = points[i], far = points[i + 1];
    for (let j = 0; j < sides; j++) {
      const k = (j + 1) % sides, a = j / sides, b = (j + 1) / sides;
      // Changing proportions can make a quad non-planar.
      polygons.push([near[j], near[k], far[k]], [near[j], far[k], far[j]]);
      uvs.push([[a, v(i)], [b, v(i)], [b, v(i + 1)]], [[a, v(i)], [b, v(i + 1)], [a, v(i + 1)]]);
    }
  }
  for (const index of [0, rings.length - 1]) {
    const { x, y, z, width, height } = rings[index];
    const center = [x, y, z];
    const project = point => [0.5 + (point[0] - x) / width * (index ? 1 : -1), 0.5 - (point[1] - y) / height];
    for (let j = 0; j < sides; j++) {
      const a = points[index][j], b = points[index][(j + 1) % sides];
      const face = index ? [center, a, b] : [center, b, a];
      polygons.push(face);
      uvs.push(face.map(project));
    }
  }
  return { polygons, uvs };
}
