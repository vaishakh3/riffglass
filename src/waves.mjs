// A solid part given waves, as it stands at a time: a ripple lifts points in a spreading ring; each wave moves a point up and down by half its height and, by
// its steepness, toward the crest (a Gerstner wave). A part that lies flat and faces up gets the waves' own normals.
// Self-contained, so the WebGL delivery page can run it on the mesh at rest instead of receiving every frame's points.
export function waveMesh({ waves, polygons, center, normals: _, shapes: __, shapeClips: ___, ...part }, seconds) {
  const flat = polygons.every(polygon => polygon.every(point => Math.abs(point[1] - polygon[0][1]) < 1e-9) &&
    (polygon[1][2] - polygon[0][2]) * (polygon[2][0] - polygon[0][0]) - (polygon[1][0] - polygon[0][0]) * (polygon[2][2] - polygon[0][2]) > 0);
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  const normals = [];
  const moved = polygons.map(polygon => {
    const turned = [];
    normals.push(turned);
    return polygon.map(point => {
      const [x, y, z] = point.map((value, axis) => value + center[axis]);
      let [dx, dy, dz, nx, ny, nz] = [0, 0, 0, 0, 1, 0];
      for (const { k, amplitude, pinch, rate, x: wx, z: wz, start, speed, width, fade } of waves) {
        if (start !== undefined) {
          // A ripple: a ring of crests `width` deep that leaves (wx, wz) at `start`, runs outward at `speed` and dies away over `fade`.
          const age = seconds - start;
          if (age < 0) continue;
          const [ox, oz] = [x - wx, z - wz];
          const reach = Math.hypot(ox, oz);
          const behind = reach - speed * age;
          const strength = amplitude * Math.exp(-age / fade - (behind / width) ** 2);
          dy += strength * Math.cos(k * behind);
          if (reach > 1e-9) {
            const slope = strength * (-2 * behind / (width * width) * Math.cos(k * behind) - k * Math.sin(k * behind));
            nx -= slope * ox / reach;
            nz -= slope * oz / reach;
          }
          continue;
        }
        const phase = k * (wx * x + wz * z) - rate * seconds;
        const cosine = Math.cos(phase);
        const sine = Math.sin(phase);
        dx += pinch * wx * cosine;
        dz += pinch * wz * cosine;
        dy += amplitude * sine;
        nx -= wx * k * amplitude * cosine;
        nz -= wz * k * amplitude * cosine;
        ny -= pinch * k * sine;
      }
      const length = Math.hypot(nx, ny, nz);
      turned.push([nx, ny, nz].map(value => Math.round(value / length * 1e5) / 1e5));
      const next = [x + dx, y + dy, z + dz];
      for (let axis = 0; axis < 3; axis++) {
        low[axis] = Math.min(low[axis], next[axis]);
        high[axis] = Math.max(high[axis], next[axis]);
      }
      return next;
    });
  });
  const middle = low.map((value, axis) => (value + high[axis]) / 2);
  return {
    ...part, kind: 'solid', center: middle, size: low.map((value, axis) => Math.max(high[axis] - value, 0.001)),
    polygons: moved.map(polygon => polygon.map(point => point.map((value, axis) => value - middle[axis]))),
    ...(flat && { normals }),
  };
}
