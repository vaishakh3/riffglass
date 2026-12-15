// Fit a full revolution around the asset's own Y axis. Each part is bounded by
// a vertical cylinder, independent of the starting yaw and of the angular sweep.
// Eye = target + D (0, sin e, cos e). In camera space an offset (x,y,z) has
// depth D - y sin e - z cos e and height y cos e - z sin e. Maximize each
// frustum inequality over the cylinder, including its near and far caps.
export function turntableView(mesh, elevation, aspect, padding, fail) {
  if (!(elevation >= -89 && elevation <= 89)) fail('Use an elevation from -89deg to 89deg.');
  if (!(aspect >= 0.1 && aspect <= 10)) fail('Use a width/height aspect from 0.1 to 10.');
  if (!(padding >= 0 && padding <= 0.45)) fail('Use a turntable padding from 0 to 0.45 per edge.');
  let low = Infinity, high = -Infinity;
  for (const { center, size } of mesh) {
    low = Math.min(low, center[1] - size[1] / 2);
    high = Math.max(high, center[1] + size[1] / 2);
  }
  const middle = (low + high) / 2;
  const theta = elevation * Math.PI / 180, s = Math.sin(theta), c = Math.cos(theta);
  const fov = 32, fill = 1 - 2 * padding;
  const slope = Math.tan(fov * Math.PI / 360) * fill;
  const side = Math.hypot(c, 1 / (aspect * slope));
  let distance = 0, depth = 0, span = 0;
  for (const { center: [x, y, z], size, polygons } of mesh) {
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
  const target = { x: 0, y: middle, z: 0 };
  const eye = { x: 0, y: middle + distance * s, z: distance * c };
  if (Math.max(Math.abs(middle), Math.abs(eye.y), eye.z) > 10000 || distance + depth >= 50000) {
    fail('The turntable camera would exceed the scene limits. Scale the asset down or move it nearer its Y axis.');
  }
  return { mode: tiny ? 'orthographic' : 'perspective', eye, target, size: tiny ? Math.max(0.01, 2 * span / fill) : fov };
}
