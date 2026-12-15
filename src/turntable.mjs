// Fit a full revolution around a vertical axis. Each part is bounded by
// a vertical cylinder, independent of the starting yaw and of the angular sweep.
// Eye = target + D (0, sin e, cos e). In camera space an offset (x,y,z) has
// depth D - y sin e - z cos e and height y cos e - z sin e. Maximize each
// frustum inequality over the cylinder, including its near and far caps.
export function turntableView(mesh, elevation, aspect, padding, fail, orbit = false) {
  if (!(elevation >= -89 && elevation <= 89)) fail('Use an elevation from -89deg to 89deg.');
  if (!(aspect >= 0.1 && aspect <= 10)) fail('Use a width/height aspect from 0.1 to 10.');
  if (!(padding >= 0 && padding <= 0.45)) fail(orbit ? 'Use orbit padding from 0 to 0.45 per edge.' : 'Use a turntable padding from 0 to 0.45 per edge.');
  function middleOf(axis) {
    let low = Infinity, high = -Infinity;
    for (const { center, size } of mesh) {
      low = Math.min(low, center[axis] - size[axis] / 2);
      high = Math.max(high, center[axis] + size[axis] / 2);
    }
    return (low + high) / 2;
  }
  // The turntable spins about the model origin. The camera can circle a
  // stationary model's bounds even when the origin is outside the mesh.
  const middle = middleOf(1), cx = orbit ? middleOf(0) : 0, cz = orbit ? middleOf(2) : 0;
  const theta = elevation * Math.PI / 180, s = Math.sin(theta), c = Math.cos(theta);
  const fov = 32, fill = 1 - 2 * padding;
  const slope = Math.tan(fov * Math.PI / 360) * fill;
  const side = Math.hypot(c, 1 / (aspect * slope));
  let distance = 0, depth = 0, span = 0;
  for (const { center, size, polygons } of mesh) {
    const x = center[0] - cx, y = center[1], z = center[2] - cz;
    let radius;
    if (!polygons) {
      radius = Math.hypot(Math.abs(x) + size[0] / 2, Math.abs(z) + size[2] / 2);
    } else {
      let square = 0;
      for (const face of polygons) for (const p of face) {
        square = Math.max(square, (x + p[0]) ** 2 + (z + p[2]) ** 2);
      }
      radius = Math.sqrt(square);
    }
    for (const dy of [y - middle - size[1] / 2, y - middle + size[1] / 2]) {
      distance = Math.max(distance, dy * s + radius * side,
        dy * (s + c / slope) + radius * Math.abs(c - s / slope),
        dy * (s - c / slope) + radius * Math.abs(c + s / slope));
      depth = Math.max(depth, Math.abs(dy * s) + radius * c);
      span = Math.max(span, radius / aspect, Math.abs(dy * c) + radius * Math.abs(s));
    }
  }
  // Millimetre-scale models can otherwise fall inside the 5 cm near plane.
  const tiny = distance < depth + 0.051;
  if (tiny) distance = depth + 0.051;
  if (orbit) {
    // Subtracting world positions to project a millimetre object far from
    // the origin costs several ulps of the larger coordinates. Expand the
    // fit in world units, including the narrower side of a portrait frame.
    const error = 32 * Number.EPSILON * Math.max(1, Math.abs(cx), Math.abs(middle), Math.abs(cz), distance) / Math.min(1, aspect);
    if (tiny) span += error;
    else distance += error / slope;
  }
  const radius = distance * c;
  const target = { x: cx, y: middle, z: cz };
  const eye = { x: cx, y: middle + distance * s, z: cz + radius };
  if (Math.max(Math.abs(middle), Math.abs(eye.y), Math.max(Math.abs(cx), Math.abs(cz)) + radius) > 10000 ||
      distance + depth >= 50000) {
    fail(orbit ? 'The camera orbit would exceed the scene limits. Scale the asset down or move it nearer the origin.'
      : 'The turntable camera would exceed the scene limits. Scale the asset down or move it nearer its Y axis.');
  }
  return { mode: tiny ? 'orthographic' : 'perspective', eye, target, size: tiny ? Math.max(0.01, 2 * span / fill) : fov,
    ...(orbit && { radius }) };
}
