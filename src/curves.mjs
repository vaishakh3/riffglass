// Serialized curves contain only numbers and arrays. A scene and its player,
// cameras and procedural geometry all solve against the same length table.
export function createCurves(fault, profileCurve) {
  const add = (a, b, k = 1) => a.map((v, i) => v + k * b[i]);
  const scale = (a, k) => a.map(v => v * k);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = a => scale(a, 1 / Math.sqrt(dot(a, a)));
  const cross = ([x, y, z], [u, v, w]) => [y * w - z * v, z * u - x * w, x * v - y * u];
  const point = ([x, y, z]) => ({ x, y, z });

  // Hermite polynomials in local span time. Store the endpoints as well to
  // return exact knots, including when the last ring wraps around to the first.
  const position = ({ p, q, a, b, c }, t) => !t ? p : t === 1 ? q :
    p.map((v, k) => v + t * (a[k] + t * (b[k] + t * c[k])));
  const direction = ({ a, b, c }, t) => unit(a.map((v, k) => v + t * (2 * b[k] + 3 * t * c[k])));
  function speed({ a, b, c }, t) {
    const x = a[0] + t * (2 * b[0] + 3 * t * c[0]);
    const y = a[1] + t * (2 * b[1] + 3 * t * c[1]);
    const z = a[2] + t * (2 * b[2] + 3 * t * c[2]);
    return Math.sqrt(x * x + y * y + z * z);
  }

  // Five-point Gauss-Legendre quadrature of |P'(t)|. Subdivide near abrupt
  // changes of speed, storing the cumulative distance at each accepted end.
  function integral(span, low, high) {
    const t = (high + low) * 0.5, h = (high - low) * 0.5;
    const a = h * 0.5384693101056831, b = h * 0.906179845938664;
    return h * (0.5688888888888889 * speed(span, t) +
      0.4786286704993665 * (speed(span, t - a) + speed(span, t + a)) +
      0.2369268850561891 * (speed(span, t - b) + speed(span, t + b)));
  }

  function measure(span, start, end, estimate, depth) {
    const mid = (start + end) * 0.5;
    const a = integral(span, start, mid), b = integral(span, mid, end);
    if (depth && Math.abs(a + b - estimate) > estimate * 1e-9) {
      measure(span, start, mid, a, depth - 1);
      measure(span, mid, end, b, depth - 1);
    } else {
      span.length += a + b;
      span.table.push([end, span.length]);
    }
  }

  function build(points, closed, loc) {
    if (points.length < (closed ? 3 : 2) || points.length > 256) {
      fault('RG302', 'curve3d() needs 2 to 256 points, at least 3 for a closed loop.', loc);
    }
    const path = points.map(({ x, y, z }) => [x, y, z]);
    if (closed) path.push(path[0]);
    const chords = path.slice(1).map((q, i) => add(q, path[i], -1));
    // Centripetal Catmull-Rom uses knot spacing proportional to sqrt(distance).
    const dt = chords.map(chord => Math.sqrt(Math.hypot(...chord)));
    if (dt.some(h => !(h * h >= 0.001 - 1e-11))) {
      fault('RG302', 'Curve points must be at least 0.001m apart along each edge. A closed curve already joins the last point to the first.', loc);
    }
    const slopes = chords.map((chord, i) => scale(chord, 1 / dt[i]));
    const tangent = path.map((_, i) => {
      if (!closed && (!i || i === chords.length)) return slopes[i ? i - 1 : 0];
      const j = i ? i - 1 : chords.length - 1, k = i % chords.length;
      const sum = dt[j] + dt[k];
      const m = add(scale(slopes[j], dt[k] / sum), slopes[k], dt[j] / sum);
      if (dot(m, m) < 1e-18) fault('RG302', 'A curve cannot reverse exactly at a knot. Offset the turning point or add a bend.', loc);
      return m;
    });
    let length = 0;
    const spans = chords.map((chord, i) => {
      const a = scale(tangent[i], dt[i]), end = scale(tangent[i + 1], dt[i]);
      const b = add(add(scale(chord, 3), a, -2), end, -1);
      const c = add(add(a, end), chord, -2);
      const span = { p: path[i], q: path[i + 1], a, b, c, start: length, length: 0, table: [[0, 0]] };
      measure(span, 0, 1, integral(span, 0, 1), 10);
      length += span.length;
      return span;
    });
    return { spans, closed, length };
  }

  // Invert one short interval. Bracket the Newton step so an almost stationary
  // endpoint cannot send the iteration outside the curve.
  function invert(span, distance) {
    if (distance <= 0) return 0;
    if (distance >= span.length) return 1;
    const { table } = span;
    let i = 0, j = table.length - 1;
    while (i + 1 < j) {
      const mid = (i + j) >> 1;
      if (table[mid][1] > distance) j = mid;
      else i = mid;
    }
    const [start, origin] = table[i], [end, last] = table[j];
    let low = start, high = end;
    let t = low + (high - low) * ((distance - origin) / (last - origin));
    for (let step = 0; step < 20; step++) {
      const error = integral(span, start, t) - (distance - origin);
      if (Math.abs(error) <= 1e-10 * span.length) break;
      if (error < 0) low = t;
      else high = t;
      const candidate = t - error / speed(span, t);
      t = candidate > low && candidate < high ? candidate : (low + high) / 2;
    }
    return t;
  }

  function sample({ spans, length, closed }, fraction, byLength, tangent, loc) {
    if (!(fraction >= 0 && fraction <= 1)) fault('RG302', 'Sample a curve at a fraction between 0 and 1.', loc);
    if (closed && fraction === 1) fraction = 0;
    let i = Math.min(spans.length - 1, Math.floor(fraction * spans.length));
    let t = fraction * spans.length - i;
    if (byLength && fraction > 0 && fraction < 1) {
      const distance = length * fraction;
      i = 0;
      let last = spans.length;
      while (i + 1 < last) {
        const mid = (i + last) >> 1;
        if (spans[mid].start > distance) last = mid;
        else i = mid;
      }
      t = invert(spans[i], distance - spans[i].start);
    }
    return point(tangent ? direction(spans[i], t) : position(spans[i], t));
  }

  function tube(path, [radius, sides, steps, taper, flatten, twist, roll], charge, loc) {
    if (!(radius >= 0.001 && radius <= 500) || !(taper >= 0.001 && taper <= 16) || !(flatten >= 0.001 && flatten <= 16)) {
      fault('RG302', 'A tube needs a radius of 0.001m to 500m, taper and flatten ratios of 0.001 to 16.', loc);
    }
    if (path.closed && (taper !== 1 || twist % 360 !== 0)) {
      fault('RG302', 'A closed tube needs taper = 1 and a whole number of turns of twist.', loc);
    }
    return surface(path, sides, steps, twist, roll, charge, loc, { radius, taper, flatten });
  }

  function sweep(path, [radii, sides, steps, twist, roll], charge, loc) {
    const count = path.spans.length + (path.closed ? 0 : 1);
    if (radii.length !== count) {
      fault('RG302', `sweep() needs one point2 radius pair per curve knot. Expected ${count}, received ${radii.length}.`, loc);
    }
    if (radii.some(({ x, y }) => !(x >= 0.0005 && x <= 500 && y >= 0.0005 && y <= 500))) {
      fault('RG302', 'Both sweep radii must be between 0.0005m and 500m.', loc);
    }
    if (path.closed && twist % 360 !== 0) fault('RG302', 'A closed sweep needs whole turns of twist.', loc);
    return surface(path, sides, steps, twist, roll, charge, loc, { radii });
  }

  function checkFace(a, b, c, from, to, loc) {
    // Keep per-triangle checks allocation-free. The vertices are already
    // shared between the triangles of a strip.
    const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
    const cx = c[0] - a[0], cy = c[1] - a[1], cz = c[2] - a[2];
    const nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx;
    // For a side triangle the interpolated centerline must stay inside
    // its plane at both ends. A thin, fast-twisting ellipse can turn a
    // face inward even if its corresponding ring edges still go forward.
    if (from && !(nx * (a[0] - from[0]) + ny * (a[1] - from[1]) + nz * (a[2] - from[2]) > 0 &&
        nx * (c[0] - to[0]) + ny * (c[1] - to[1]) + nz * (c[2] - to[2]) > 0)) {
      fault('RG302', 'A sweep face turns inward. Reduce twist or add steps around a bend.', loc);
    }
    // A small part far from the origin can lose a face in float32 buffers.
    const x = Math.fround(a[0]), y = Math.fround(a[1]), z = Math.fround(a[2]);
    const ux = Math.fround(b[0]) - x, uy = Math.fround(b[1]) - y, uz = Math.fround(b[2]) - z;
    const vx = Math.fround(c[0]) - x, vy = Math.fround(c[1]) - y, vz = Math.fround(c[2]) - z;
    if (!(nx * (uy * vz - uz * vy) + ny * (uz * vx - ux * vz) + nz * (ux * vy - uy * vx) > 0)) {
      fault('RG302', 'A sweep face collapses or flips at float32 precision. Move the path nearer the origin or increase the radii.', loc);
    }
  }

  function surface({ spans, length, closed }, sides, steps, twist, roll, charge, loc, { radius, taper, flatten, radii }) {
    const kind = radii ? 'sweep' : 'tube';
    if (![twist, roll].every(angle => Number.isFinite(angle) && Math.abs(angle) <= 36000)) {
      fault('RG302', `${radii ? 'Sweep' : 'Tube'} twist and roll must be within 36,000 degrees.`, loc);
    }
    if (sides < 3 || sides > 64 || steps < 1 || steps > 64) {
      fault('RG302', `A ${kind} takes 3 to 64 sides and 1 to 64 steps per span.`, loc);
    }
    const segments = steps * spans.length;
    const faces = 2 * sides * (segments + (closed ? 0 : 1));
    if (faces > 4096) fault('RG302', `This ${kind} has ${faces} triangles. Reduce sides or steps to fit 4,096.`, loc);
    charge(segments * 2 + (faces >> 3), loc);
    const profile = radii && profileCurve(radii, spans.map(span => span.length), ['x', 'y'], closed);

    // Transport an initial transverse axis using the shortest rotation between
    // tangents. No Frenet normal is needed at an inflection or on a straight.
    const rings = [];
    for (let i = 0; i <= segments; i++) {
      const span = spans[Math.min(spans.length - 1, Math.floor(i / steps))];
      const distance = (i === segments ? 1 : (i % steps) / steps) * span.length;
      const t = invert(span, distance);
      const p = position(span, t), axis = direction(span, t);
      const prev = rings.at(-1);
      let u = Math.abs(axis[0]) < 0.95 ? [1, 0, 0] : [0, 1, 0];
      if (prev) {
        const d = 1 + dot(prev.axis, axis);
        if (d < 1e-9) fault('RG302', `${radii ? 'Sweep' : 'Tube'} rings face opposite ways. Increase steps around a sharp bend.`, loc);
        u = add(prev.u, add(prev.axis, axis), -dot(prev.u, axis) / d);
      }
      u = unit(add(u, axis, -dot(u, axis)));
      rings.push({ p, axis, u, v: cross(axis, u), fraction: (span.start + distance) / length });
    }
    // Distribute the accumulated frame rotation by physical distance.
    const last = rings.at(-1);
    const correction = closed ? Math.atan2(dot(last.v, rings[0].u), dot(last.u, rings[0].u)) : 0;
    const circle = Array.from({ length: sides }, (_, i) => {
      const angle = i * (2 * Math.PI / sides);
      return [Math.cos(angle), Math.sin(angle)];
    });
    const loops = [];
    for (const { p, u, v, fraction } of rings) {
      if (closed && loops.length === segments) {
        loops.push(loops[0]);
        break;
      }
      const angle = (roll + twist * fraction) * (Math.PI / 180) + fraction * correction;
      if (profile) {
        // The radius varies with physical distance along this span.
        const i = loops.length;
        const r = i === segments ? radii.at(-1) : profile(Math.floor(i / steps), (i % steps) / steps);
        const a = Math.cos(angle), b = Math.sin(angle);
        loops.push(circle.map(([x, y]) => add(add(p, u, a * x * r.x - b * y * r.y), v, b * x * r.x + a * y * r.y)));
        continue;
      }
      const size = radius * (1 + (taper - 1) * fraction);
      const a = Math.cos(angle) * size, b = Math.sin(angle) * size;
      loops.push(circle.map(([x, y]) => add(add(p, u, a * x - b * y * flatten), v, b * x + a * y * flatten)));
    }

    const polygons = [], uvs = [];
    for (let i = 0; i < segments; i++) {
      const near = loops[i], far = loops[i + 1], start = rings[i].fraction, end = rings[i + 1].fraction;
      if (profile) {
        const turn = (twist * Math.PI / 180 + correction) * (spans[Math.floor(i / steps)].length / length / steps);
        if (Math.abs(turn) >= Math.PI / 2) fault('RG302', 'Sweep twist needs less than a quarter turn per step. Increase steps.', loc);
        // The centerline must pass forward through both sections. If
        // an inside edge doubles back, the strip folds through itself.
        for (let j = 0; j < sides; j++) {
          const edge = add(far[j], near[j], -1);
          if (!(dot(edge, rings[i].axis) > 0 && dot(edge, rings[i + 1].axis) > 0)) {
            fault('RG302', 'Sweep rings fold at a bend. Use smaller radii or a gentler curve.', loc);
          }
        }
      }
      for (let j = 0; j < sides; j++) {
        const k = (j + 1) % sides, a = j / sides, b = (j + 1) / sides;
        if (profile) {
          checkFace(near[j], near[k], far[k], rings[i].p, rings[i + 1].p, loc);
          checkFace(near[j], far[k], far[j], rings[i].p, rings[i + 1].p, loc);
        }
        polygons.push([near[j], near[k], far[k]], [near[j], far[k], far[j]]);
        uvs.push([[a, start], [b, start], [b, end]], [[a, start], [b, end], [a, end]]);
      }
    }
    if (!closed) for (const index of [0, segments]) {
      const rim = loops[index], center = rings[index].p;
      const map = n => [0.5 + circle[n][0] * (index ? 0.5 : -0.5), 0.5 - circle[n][1] * 0.5];
      for (let j = 0; j < sides; j++) {
        const k = (j + 1) % sides, a = index ? j : k, b = index ? k : j;
        if (profile) checkFace(center, rim[a], rim[b], null, null, loc);
        polygons.push([center, rim[a], rim[b]]);
        uvs.push([[0.5, 0.5], map(a), map(b)]);
      }
    }
    return { polygons, uvs };
  }
  return { build, sample, tube, sweep };
}
